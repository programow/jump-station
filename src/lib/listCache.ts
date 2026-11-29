import { listen } from '@tauri-apps/api/event';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import {
    DEFAULT_LIST_REFRESH_MINUTES,
    LIST_REFRESH_CHANGED_EVENT,
    getListRefreshMinutes,
} from './settings';

interface Snapshot<T> {
    data: T | null;
    loading: boolean;
    error: string | null;
}
interface Stored<T> {
    generation: string;
    updatedAt: number;
    data: T | null;
}
interface Entry<T> {
    stored: Stored<T>;
    raw: string | null;
    snapshot: Snapshot<T>;
    listeners: Set<() => void>;
    flight?: Promise<T>;
    failedAt: number;
}

const prefix = 'jump-station:list-cache:v1:';
const entries = new Map<string, Entry<unknown>>();
const disabled = { data: null, loading: false, error: null };
const missing = { data: null, updatedAt: 0, generation: '' };

function update<T>(entry: Entry<T>, error: string | null = null) {
    entry.snapshot = {
        data: entry.stored.data,
        loading: !!entry.flight || (entry.stored.data === null && !error),
        error,
    };
}
function publish<T>(entry: Entry<T>) {
    for (const notify of entry.listeners) notify();
}

function sync<T>(key: string, entry: Entry<T>) {
    let raw: string | null;
    try {
        raw = localStorage.getItem(prefix + key);
    } catch {
        return;
    }
    if (raw === entry.raw) return;
    let next: Stored<T> = missing;
    if (raw !== null) {
        try {
            const item = JSON.parse(raw);
            if (
                item &&
                typeof item.generation === 'string' &&
                Number.isFinite(item.updatedAt) &&
                'data' in item
            )
                next = item;
        } catch {
            /* Discard an unreadable cache entry. */
        }
    }
    if (next.generation !== entry.stored.generation) entry.flight = undefined;
    entry.raw = raw;
    entry.stored = next;
    entry.failedAt = 0;
    update(entry);
}

function entryFor<T>(key: string): Entry<T> {
    let entry = entries.get(key) as Entry<T> | undefined;
    if (!entry) {
        entry = {
            stored: missing,
            raw: null,
            snapshot: { ...disabled, loading: true },
            listeners: new Set(),
            failedAt: 0,
        };
        entries.set(key, entry as Entry<unknown>);
    }
    sync(key, entry);
    return entry;
}

// Date-based PR queries produce new keys over time. Retire unused snapshots
// periodically and reclaim older cache entries if the webview runs low on space.
const day = 86_400_000;
let lastCleanup = 0;

function storageCandidates(keep: string) {
    const candidates: { key: string; time: number }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(prefix) || key === keep) continue;
        const local = entries.get(key.slice(prefix.length));
        if (local?.listeners.size || local?.flight) continue;
        let time = 0;
        try {
            time = Number(JSON.parse(localStorage.getItem(key) ?? 'null')?.updatedAt) || 0;
        } catch {}
        candidates.push({ key, time });
    }
    return candidates.sort((a, b) => a.time - b.time);
}

function evict(key: string) {
    localStorage.removeItem(key);
    entries.delete(key.slice(prefix.length));
}

function store<T>(key: string, entry: Entry<T>, record: Stored<T>) {
    entry.stored = record;
    try {
        const raw = JSON.stringify(record);
        const storageKey = prefix + key;
        const now = Date.now();
        if (now - lastCleanup >= day) {
            lastCleanup = now;
            for (const item of storageCandidates(storageKey)) {
                if (item.time < now - 30 * day) evict(item.key);
            }
        }
        try {
            localStorage.setItem(storageKey, raw);
        } catch (err) {
            if (!(err instanceof DOMException && err.name === 'QuotaExceededError')) throw err;
            for (const item of storageCandidates(storageKey)) {
                evict(item.key);
                try {
                    localStorage.setItem(storageKey, raw);
                    break;
                } catch {}
            }
            if (localStorage.getItem(storageKey) !== raw) return;
        }
        entry.raw = raw;
    } catch {
        /* A full or unavailable browser store can still use this window's in-memory copy. */
    }
}

export function invalidateCachedList(key: string) {
    const entry = entryFor(key);
    entry.flight = undefined;
    entry.failedAt = 0;
    store(key, entry, { data: null, updatedAt: Date.now(), generation: crypto.randomUUID() });
    update(entry);
    publish(entry);
}

async function fetchList<T>(
    key: string,
    load: () => Promise<T>,
    ttl: number,
    force: boolean,
): Promise<T> {
    const entry = entryFor<T>(key);
    if (entry.flight) return entry.flight;
    const fresh = () => entry.stored.data !== null && Date.now() - entry.stored.updatedAt < ttl;
    if (!force && fresh()) return entry.stored.data as T;

    const before = entry.stored;
    async function fetchLocked() {
        sync(key, entry);
        if (before.generation !== entry.stored.generation) throw new Error('List was invalidated');
        // Another webview may have completed the same request while this one waited for the lock.
        if (fresh() && (!force || before !== entry.stored)) return entry.stored.data as T;
        const data = await load();
        sync(key, entry);
        if (before.generation !== entry.stored.generation) throw new Error('List was invalidated');
        store(key, entry, { data, updatedAt: Date.now(), generation: before.generation });
        return data;
    }
    const flight = Promise.resolve().then(async (): Promise<T> => {
        if (navigator.locks) return await navigator.locks.request(prefix + key, fetchLocked);
        return fetchLocked();
    });
    entry.flight = flight;
    entry.failedAt = 0;
    update(entry);
    publish(entry);
    try {
        const data = await flight;
        if (entry.flight === flight) {
            entry.flight = undefined;
            update(entry);
            publish(entry);
        }
        return data;
    } catch (err) {
        if (entry.flight === flight) {
            entry.flight = undefined;
            entry.failedAt = Date.now();
            update(entry, err instanceof Error ? err.message : String(err));
            publish(entry);
        }
        throw err;
    }
}

export async function readCachedList<T>(key: string, load: () => Promise<T>, force = false) {
    const minutes = await getListRefreshMinutes().catch(() => DEFAULT_LIST_REFRESH_MINUTES);
    return fetchList(key, load, minutes * 60_000, force);
}

export function getCachedListSnapshot<T>(key: string): Snapshot<T> {
    return entryFor<T>(key).snapshot;
}

export function subscribeCachedList<T>(key: string, load: () => Promise<T>, notify: () => void) {
    const entry = entryFor<T>(key);
    let closed = false;
    let ttl = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
        clearTimeout(timer);
        if (closed || !ttl || entry.flight || document.hidden) return;
        const due = Math.max(entry.stored.updatedAt, entry.failedAt) + ttl;
        // Empty/invalidated keys are due immediately even when a fake clock starts at zero.
        const delay =
            entry.stored.data === null && !entry.failedAt ? 0 : Math.max(0, due - Date.now());
        timer = setTimeout(
            () => {
                if (delay > 2_147_483_647) schedule();
                else
                    void fetchList(key, load, ttl, false)
                        .catch(() => {})
                        .finally(schedule);
            },
            Math.min(delay, 2_147_483_647),
        );
    }
    function changed() {
        notify();
        schedule();
    }
    function check() {
        sync(key, entry);
        changed();
    }
    function onStorage(event: StorageEvent) {
        if (event.key === null || event.key === prefix + key) check();
    }
    entry.listeners.add(changed);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    let intervalChanged = false;
    const unlisten = listen<number>(LIST_REFRESH_CHANGED_EVENT, ({ payload }) => {
        intervalChanged = true;
        ttl = payload * 60_000;
        schedule();
    }).catch(() => undefined);
    // Register first so a save between mounting and reading the saved interval cannot be missed.
    void unlisten.then(async () => {
        if (closed) return;
        const minutes = await getListRefreshMinutes().catch(() => DEFAULT_LIST_REFRESH_MINUTES);
        if (!intervalChanged) ttl = minutes * 60_000;
        schedule();
    });
    return () => {
        closed = true;
        clearTimeout(timer);
        entry.listeners.delete(changed);
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', check);
        void unlisten.then((stop) => stop?.());
    };
}

export function useCachedList<T>(key: string | null, load: () => Promise<T>) {
    const loader = useRef({ key, load });
    if (loader.current.key !== key) loader.current = { key, load };
    else loader.current.load = load;
    const current = loader.current;
    const subscribe = useCallback(
        (notify: () => void) =>
            key === null ? () => {} : subscribeCachedList(key, () => current.load(), notify),
        [key, current],
    );
    const snapshot = useSyncExternalStore(subscribe, () =>
        key === null ? disabled : getCachedListSnapshot<T>(key),
    );
    const refresh = useCallback(async () => {
        if (key !== null) await readCachedList(key, () => current.load(), true).catch(() => {});
    }, [key, current]);
    return { ...snapshot, refresh };
}
