import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import {
    listPullRequests,
    readGithubPreference,
    saveGithubPreference,
    selectedPrs,
    useGitHubList,
    useGitHubStatus,
} from './github';
import { getListRefreshMinutes } from './settings';

// Shared between manual and scheduled actions in this webview.
const pending = new Map<string, Promise<void>>();

export function approvePr(login: string, orgs: string[], url: string) {
    const id = `${login.toLowerCase()}/${url}`;
    const existing = pending.get(id);
    if (existing) return existing;
    const flight = invoke<boolean>('approve_github_pr', { url, login, organizations: orgs })
        .then((ok) => {
            if (ok) saveGithubPreference(login, 'approved', (list) => [...new Set([...list, url])]);
        })
        .finally(() => pending.delete(id));
    pending.set(id, flight);
    return flight;
}
export function approvalScope(orgs: string[]) {
    return orgs
        .map((o) => o.toLowerCase())
        .sort()
        .join(',');
}

export function useGitHubAutoApproval() {
    const { status } = useGitHubStatus();
    const login = status?.login;
    const [orgs] = useGitHubList(login, 'orgs');
    const [consent] = useGitHubList(login, 'autoApprove');
    const scope = approvalScope(orgs);
    const enabled = Boolean(scope) && scope === consent[0];

    useEffect(() => {
        if (!login || !enabled) return;
        let active = true;
        let timer: ReturnType<typeof setTimeout>;
        const keepGoing = () =>
            active &&
            readGithubPreference(login, 'autoApprove')[0] === scope &&
            approvalScope(readGithubPreference(login, 'orgs')) === scope;
        async function tick(account: string) {
            if (!keepGoing()) return;
            try {
                const orgs = scope.split(',');
                const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
                const prs = selectedPrs(await listPullRequests(account, orgs, since), orgs);
                for (const pr of prs) {
                    if (!keepGoing()) break;
                    if (pr.isDraft || readGithubPreference(account, 'approved').includes(pr.url))
                        continue;
                    try {
                        await approvePr(account, orgs, pr.url);
                    } catch (err) {
                        console.warn('Automatic PR review failed', String(err));
                    }
                }
            } catch (err) {
                console.warn('Automatic PR refresh failed', String(err));
            } finally {
                const minutes = await getListRefreshMinutes().catch(() => 10);
                if (keepGoing()) timer = setTimeout(() => void tick(account), minutes * 60_000);
            }
        }
        timer = setTimeout(() => void tick(login), 2000);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [enabled, login, scope]);
}
