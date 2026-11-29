import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { checkGitHub, readGithubPreference, saveGithubPreference } from '../lib/github';
import { GitHubSettings } from './GitHubSettings';
import { PullRequestsPanel } from './PullRequestsPanel';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const pr = (owner: string, number: number) => ({
    number,
    title: `${owner} change`,
    url: `https://github.com/${owner}/web/pull/${number}`,
    repository: { nameWithOwner: `${owner}/web` },
    author: { login: 'coder' },
    isDraft: false,
    updatedAt: '2026-11-01',
});

beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
});

it('installs and connects GitHub, then offers member and outside-collaborator organizations', async () => {
    let installed = false;
    let login: string | null = null;
    invoke.mockImplementation(async (command) => {
        if (command === 'github_status') return { installed, login };
        if (command === 'install_github_cli') {
            installed = true;
            return;
        }
        if (command === 'login_github') {
            login = 'sample';
            return;
        }
        if (command === 'github_organizations') return ['acme', 'other'];
        throw new Error(command);
    });
    await checkGitHub(true);
    render(<GitHubSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Install GitHub CLI' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to GitHub' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'acme' }));
    fireEvent.change(screen.getByLabelText('GitHub organization name'), {
        target: { value: 'Outside' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(readGithubPreference('sample', 'orgs')).toEqual(['acme', 'Outside']);
    expect(screen.getByLabelText('other')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Move Outside up'));
    expect(readGithubPreference('sample', 'orgs')).toEqual(['Outside', 'acme']);
    fireEvent.click(screen.getByLabelText('acme'));
    expect(readGithubPreference('sample', 'orgs')).toEqual(['Outside']);
});

it('scopes Mine, Friends and Home including pins and refreshes after organization changes', async () => {
    invoke.mockImplementation(async (command) => {
        if (command === 'github_status') return { installed: true, login: 'reader' };
        if (command === 'github_pull_requests') return [pr('First', 1), pr('Second', 2)];
        if (command === 'open_url') return;
        throw new Error(command);
    });
    await checkGitHub(true);
    const close = vi.fn();
    const { unmount } = render(<PullRequestsPanel onOpenPr={close} />);
    await screen.findByText(/Choose GitHub organizations/);
    expect(invoke).not.toHaveBeenCalledWith('github_pull_requests', expect.anything());
    act(() => {
        saveGithubPreference('reader', 'pins', () => [pr('Second', 2).url]);
        saveGithubPreference('reader', 'orgs', () => ['FIRST']);
    });
    const item = await screen.findByText('First change');
    expect(screen.queryByText('Second change')).toBeNull();
    fireEvent.click(item);
    await waitFor(() => expect(close).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Friends' }));
    await screen.findByText('First change');
    expect(invoke).toHaveBeenCalledWith('github_pull_requests', {
        login: 'reader',
        organizations: ['FIRST'],
        since: expect.any(String),
    });
    expect(screen.queryByText('Second change')).toBeNull();
    unmount();
    const home = render(<PullRequestsPanel compact />);
    await screen.findByText('First change');
    expect(screen.queryByText('Second change')).toBeNull();
    act(() => saveGithubPreference('reader', 'orgs', () => ['second']));
    await screen.findByText('Second change');
    expect(screen.queryByText('First change')).toBeNull();
    fireEvent.click(home.getByRole('button', { name: 'Refresh pull requests' }));
    await waitFor(() =>
        expect(
            invoke.mock.calls.filter(
                ([name, args]) =>
                    name === 'github_pull_requests' && args.organizations[0] === 'second',
            ).length,
        ).toBe(2),
    );
});
