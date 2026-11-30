import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
    checkGitHub,
    readGithubPreference,
    saveGithubPreference,
    setRepositoryFilter,
} from './github';
import { useGitHubAutoApproval } from './githubApproval';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => {
    vi.useRealTimers();
});

it('clears approval consent on org membership changes and isolates it by account', () => {
    localStorage.clear();
    saveGithubPreference('first', 'orgs', () => ['Acme', 'Second']);
    saveGithubPreference('first', 'autoApprove', () => ['acme,second']);
    expect(readGithubPreference('other', 'autoApprove')).toEqual([]);
    saveGithubPreference('first', 'orgs', () => ['Second', 'Acme']);
    expect(readGithubPreference('first', 'autoApprove')).toEqual(['acme,second']);
    saveGithubPreference('first', 'orgs', () => ['Acme']);
    saveGithubPreference('first', 'orgs', () => ['Acme', 'Second']);
    expect(readGithubPreference('first', 'autoApprove')).toEqual([]);
});

it('only approves eligible scoped PRs after opt-in and cancels stale searches', async () => {
    localStorage.clear();
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    let suspend = false;
    const sample = (owner: string, number: number, isDraft = false) => ({
        url: `https://github.com/${owner}/repo/pull/${number}`,
        repository: { nameWithOwner: `${owner}/repo` },
        isDraft,
    });
    invoke.mockImplementation(async (command) => {
        if (command === 'github_status') return { installed: true, login: 'reviewer' };
        if (command === 'github_pull_requests') {
            if (suspend)
                await new Promise<void>((resolve) => {
                    release = resolve;
                });
            return [sample('co', 1), sample('co', 2, true), sample('outside', 3)];
        }
        if (command === 'approve_github_pr') return true;
        throw new Error(command);
    });
    await checkGitHub(true);
    saveGithubPreference('reviewer', 'orgs', () => ['co']);
    // The previous release could save owner-wide consent without any repository picks.
    saveGithubPreference('reviewer', 'autoApprove', () => ['co']);
    const { unmount } = renderHook(useGitHubAutoApproval);
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(invoke).not.toHaveBeenCalledWith('github_pull_requests', expect.anything());
    act(() => {
        setRepositoryFilter('reviewer', 'co', null);
        saveGithubPreference('reviewer', 'autoApprove', () => ['co']);
    });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(invoke.mock.calls.filter(([c]) => c === 'approve_github_pr')).toEqual([
        [
            'approve_github_pr',
            { url: sample('co', 1).url, login: 'reviewer', organizations: ['co'] },
        ],
    ]);
    act(() => saveGithubPreference('reviewer', 'approved', () => []));
    suspend = true;
    await act(() => vi.advanceTimersByTimeAsync(600000));
    expect(release).toBeDefined();
    act(() => saveGithubPreference('reviewer', 'orgs', () => ['other']));
    await act(async () => {
        release?.();
    });
    expect(invoke.mock.calls.filter(([c]) => c === 'approve_github_pr')).toHaveLength(1);
    unmount();
});
