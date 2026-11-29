import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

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
const prefKey = (login: string, name: Preference) =>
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
export function useGitHubList(login: string | null | undefined, name: Preference) {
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
    const raw = useSyncExternalStore(subscribe, read);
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

export function selectedPrs(list: PullRequest[], organizations: string[]) {
    const allowed = new Set(organizations.map((org) => org.toLowerCase()));
    return list.filter((pr) =>
        allowed.has((pr.repository.nameWithOwner.split('/')[0] ?? '').toLowerCase()),
    );
}

export function prsKey(login: string | null | undefined, orgs: string[], since: string | null) {
    if (!login || !orgs.length) return null;
    return `github:prs:${login.toLowerCase()}:${orgs
        .map((o) => o.toLowerCase())
        .sort()
        .join(',')}:${since ?? 'mine'}`;
}
export function listPullRequests(login: string, organizations: string[], since: string | null) {
    return invoke<PullRequest[]>('github_pull_requests', { login, organizations, since });
}
