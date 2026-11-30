import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

export interface PullRequest {
    url: string;
    title: string;
    number: number;
    isDraft: boolean;
    repository: { nameWithOwner: string };
    updatedAt: string;
    author: { login: string } | null;
}

interface GitHubStatus {
    installed: boolean;
    login: string | null;
}
type StatusSnapshot = { status: GitHubStatus | null; error: string };
const statusListeners = new Set<() => void>();
let snapshot: StatusSnapshot = { status: null, error: '' };
let checkedAt = 0;
let flight: Promise<void> | undefined;

export function checkGitHub(force = false) {
    if (flight) return flight;
    if (!force && Date.now() - checkedAt < 60_000) return Promise.resolve();
    flight = invoke<GitHubStatus>('github_status')
        .then(
            (status) => {
                snapshot = { status, error: '' };
            },
            (err) => {
                snapshot = { status: snapshot.status, error: String(err) };
            },
        )
        .finally(() => {
            checkedAt = Date.now();
            flight = undefined;
            for (const notify of statusListeners) notify();
        });
    return flight;
}

function observeStatus(notify: () => void) {
    statusListeners.add(notify);
    return () => {
        statusListeners.delete(notify);
    };
}

export function useGitHubStatus() {
    const state = useSyncExternalStore(observeStatus, () => snapshot);
    useEffect(() => {
        void checkGitHub();
        const refresh = () => {
            void checkGitHub();
        };
        window.addEventListener('focus', refresh);
        return () => window.removeEventListener('focus', refresh);
    }, []);
    return state;
}

const prefEvent = 'jump-station:github-preferences';
type Preference = 'orgs' | 'pins' | 'approved' | 'autoApprove';
const prefKey = (login: string, name: Preference | 'repositories') =>
    `jump-station:github:${login.toLowerCase()}:${name}`;
export function readGithubPreference(login: string, name: Preference) {
    return strings(localStorage.getItem(prefKey(login, name)));
}
export function saveGithubPreference(
    login: string,
    name: Preference,
    change: (items: string[]) => string[],
) {
    const current = readGithubPreference(login, name);
    const next = change([...current]);
    if (
        name === 'orgs' &&
        current
            .map((o) => o.toLowerCase())
            .sort()
            .join(',') !==
            next
                .map((o) => o.toLowerCase())
                .sort()
                .join(',')
    ) {
        localStorage.removeItem(prefKey(login, 'autoApprove'));
    }
    localStorage.setItem(prefKey(login, name), JSON.stringify(next));
    window.dispatchEvent(new Event(prefEvent));
}
function usePreferenceValue(login: string | null | undefined, name: Preference | 'repositories') {
    const key = login ? prefKey(login, name) : null;
    const subscribe = useCallback((changed: () => void) => {
        window.addEventListener(prefEvent, changed);
        window.addEventListener('storage', changed);
        return () => {
            window.removeEventListener(prefEvent, changed);
            window.removeEventListener('storage', changed);
        };
    }, []);
    const read = useCallback(() => (key ? localStorage.getItem(key) : null), [key]);
    return useSyncExternalStore(subscribe, read);
}
export function useGitHubList(login: string | null | undefined, name: Preference) {
    const raw = usePreferenceValue(login, name);
    const save = (transform: (items: string[]) => string[]) => {
        if (login) saveGithubPreference(login, name, transform);
    };
    return [strings(raw), save] as const;
}

function strings(raw: string | null): string[] {
    try {
        const value: unknown = JSON.parse(raw ?? '[]');
        return Array.isArray(value)
            ? value.filter((item): item is string => typeof item === 'string')
            : [];
    } catch {
        return [];
    }
}

// Missing entries have no picks. Only an explicit null follows the entire organization.
function repositoryFilters(raw: string | null) {
    const filters = new Map<string, string[] | null>();
    if (raw) {
        try {
            for (const [org, names] of Object.entries(JSON.parse(raw))) {
                if (names === null) filters.set(org, null);
                else if (Array.isArray(names))
                    filters.set(
                        org,
                        names.filter((v) => typeof v === 'string'),
                    );
            }
        } catch {
            /* No saved repository filters. */
        }
    }
    return filters;
}

export function useRepositoryFilters(login: string | null | undefined) {
    const raw = usePreferenceValue(login, 'repositories');
    return useMemo(() => repositoryFilters(raw), [raw]);
}

export function setRepositoryFilter(login: string, org: string, names: string[] | null) {
    const key = prefKey(login, 'repositories');
    const filters = repositoryFilters(localStorage.getItem(key));
    filters.set(
        org.toLowerCase(),
        names === null ? null : [...new Set(names.map((n) => n.toLowerCase()))].sort(),
    );
    localStorage.removeItem(prefKey(login, 'autoApprove'));
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(filters)));
    window.dispatchEvent(new Event(prefEvent));
}

export function prSources(orgs: string[], filters: Map<string, string[] | null>) {
    return orgs.flatMap((org) => {
        const selected = filters.get(org.toLowerCase());
        return selected === null ? [org] : (selected ?? []).map((repo) => `${org}/${repo}`);
    });
}

export function currentPrSources(login: string) {
    return prSources(
        readGithubPreference(login, 'orgs'),
        repositoryFilters(localStorage.getItem(prefKey(login, 'repositories'))),
    );
}

export function selectedPrs(list: PullRequest[], sources: string[]) {
    const allowed = new Set(sources.map((s) => s.toLowerCase()));
    return list.filter((pr) => {
        const repo = pr.repository.nameWithOwner.toLowerCase();
        return allowed.has(repo) || allowed.has(repo.split('/')[0] ?? '');
    });
}

export function prsKey(login: string | null | undefined, sources: string[], since: string | null) {
    if (!login || !sources.length) return null;
    return `github:prs:${login.toLowerCase()}:${sources
        .map((o) => o.toLowerCase())
        .sort()
        .join(',')}:${since ?? 'mine'}`;
}
export function sourceArgs(sources: string[]) {
    const repositories = sources.filter((s) => s.includes('/'));
    return {
        organizations: sources.filter((s) => !s.includes('/')),
        ...(repositories.length ? { repositories } : {}),
    };
}
export function listPullRequests(login: string, sources: string[], since: string | null) {
    return invoke<PullRequest[]>('github_pull_requests', { login, ...sourceArgs(sources), since });
}
