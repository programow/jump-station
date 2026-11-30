import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import {
    checkGitHub,
    currentPrSources,
    readGithubPreference,
    saveGithubPreference,
    setRepositoryFilter,
} from '../lib/github';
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
        if (command === 'github_repositories') return ['web'];
        throw new Error(command);
    });
    await checkGitHub(true);
    render(<GitHubSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Install GitHub CLI' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to GitHub' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'acme' }));
    expect(screen.getByRole('searchbox', { name: 'Search repositories in acme' })).toHaveFocus();
    fireEvent.change(screen.getByLabelText('GitHub organization name'), {
        target: { value: 'Outside' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('searchbox', { name: 'Search repositories in Outside' })).toHaveFocus();
    expect(currentPrSources('sample')).toEqual([]);
    expect(readGithubPreference('sample', 'orgs')).toEqual(['acme', 'Outside']);
    expect(screen.getByLabelText('other')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Move Outside up'));
    expect(readGithubPreference('sample', 'orgs')).toEqual(['Outside', 'acme']);
    fireEvent.click(screen.getByLabelText('acme'));
    expect(readGithubPreference('sample', 'orgs')).toEqual(['Outside']);
});

it('keeps saved picks and treats organizations without a saved repository list as empty', () => {
    localStorage.setItem(
        'jump-station:github:existing:orgs',
        JSON.stringify(['Acme', 'Empty', 'Default']),
    );
    localStorage.setItem(
        'jump-station:github:existing:repositories',
        JSON.stringify({ acme: ['web', 'sdk'], empty: [] }),
    );
    expect(currentPrSources('existing')).toEqual(['Acme/web', 'Acme/sdk']);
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
    await screen.findByText(/Choose repositories in Settings/);
    expect(invoke).not.toHaveBeenCalledWith('github_pull_requests', expect.anything());
    act(() => {
        setRepositoryFilter('reader', 'FIRST', null);
        setRepositoryFilter('reader', 'second', null);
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

it.each([true, false])(
    'copies a PR link without opening or dismissing the overlay (compact=%s)',
    async (compact) => {
        const user = userEvent.setup();
        const item = pr('Example', 42);
        invoke.mockImplementation(async (command) => {
            if (command === 'github_status') return { installed: true, login: 'copy-test' };
            if (command === 'github_pull_requests') return [item];
            throw new Error(command);
        });
        saveGithubPreference('copy-test', 'orgs', () => ['Example']);
        setRepositoryFilter('copy-test', 'Example', ['web']);
        await checkGitHub(true);
        const dismiss = vi.fn();
        render(<PullRequestsPanel compact={compact} onOpenPr={dismiss} />);
        const copy = await screen.findByRole('button', { name: 'Copy link to PR #42' });
        await user.click(copy);
        expect(await navigator.clipboard.readText()).toBe(item.url);
        expect(copy).toHaveAttribute('title', 'Copied');
        expect(invoke).not.toHaveBeenCalledWith('open_url', expect.anything());
        expect(dismiss).not.toHaveBeenCalled();
    },
);

it('searches the whole repository catalog and restores the account’s choices', async () => {
    const login = 'repo-picker';
    const org = 'Acme';
    const repoNames = Array.from({ length: 75 }, (_, i) => `project-${i + 1}`);
    invoke.mockImplementation(async (command) => {
        if (command === 'github_status') return { installed: true, login };
        if (command === 'github_organizations') return [org, 'Outside'];
        if (command === 'github_repositories') return [...repoNames, 'Zebra-API'];
        throw new Error(command);
    });
    await checkGitHub(true);
    saveGithubPreference(login, 'orgs', () => [org]);
    const view = render(<GitHubSettings />);
    expect(screen.getByRole('searchbox')).toBeVisible();
    expect(currentPrSources(login)).toEqual([]);
    await screen.findByRole('button', { name: 'Show more repositories' });
    expect(invoke).toHaveBeenCalledWith('github_repositories', { login, owner: org });
    expect(screen.queryByLabelText('Zebra-API')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ZEBRA' } });
    fireEvent.click(screen.getByLabelText('Zebra-API'));
    view.unmount();
    render(<GitHubSettings />);
    await screen.findByLabelText('Outside');
    expect(screen.getByText('1 selected')).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Show more repositories' }));
    expect(screen.getByLabelText('Zebra-API')).toBeChecked();
    expect(screen.getByLabelText('project-1')).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Follow all repositories' }));
    expect(screen.getByText('All repos')).toBeVisible();
    expect(currentPrSources(login)).toEqual([org]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zebra' } });
    expect(screen.getByLabelText('Zebra-API')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Zebra-API'));
    expect(currentPrSources(login)).toHaveLength(repoNames.length);
    expect(currentPrSources(login)).not.toContain('Acme/zebra-api');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('searchbox')).toBeVisible();
    expect(currentPrSources(login)).toEqual([]);
});

it('applies exact repository choices across Mine, Friends, Home and pins alongside whole organizations', async () => {
    const login = 'scoped-reader';
    const other = {
        ...pr('Acme', 2),
        repository: { nameWithOwner: 'Acme/web-old' },
        title: 'Excluded',
        url: 'https://github.com/Acme/web-old/pull/2',
    };
    invoke.mockImplementation(async (command) => {
        if (command === 'github_status') return { installed: true, login };
        if (command === 'github_pull_requests') return [other, pr('Acme', 1), pr('Second', 3)];
        throw new Error(command);
    });
    await checkGitHub(true);
    saveGithubPreference(login, 'orgs', () => ['Acme', 'Second']);
    setRepositoryFilter(login, 'Second', null);
    saveGithubPreference(login, 'autoApprove', () => ['acme,second']);
    saveGithubPreference(login, 'pins', () => [other.url]);
    setRepositoryFilter(login, 'acme', ['WEB']);
    expect(readGithubPreference(login, 'autoApprove')).toEqual([]);
    const page = render(<PullRequestsPanel />);
    await screen.findByText('Acme change');
    expect(screen.getByText('Second change')).toBeVisible();
    expect(screen.queryByText('Excluded')).toBeNull();
    const args = { login, organizations: ['Second'], repositories: ['Acme/web'] };
    expect(invoke).toHaveBeenCalledWith('github_pull_requests', { ...args, since: null });
    fireEvent.click(screen.getByRole('tab', { name: 'Friends' }));
    await screen.findByText('Acme change');
    expect(invoke).toHaveBeenCalledWith('github_pull_requests', {
        ...args,
        since: expect.any(String),
    });
    expect(screen.queryByText('Excluded')).toBeNull();
    page.unmount();
    render(<PullRequestsPanel compact />);
    await screen.findByText('Acme change');
    expect(screen.queryByText('Excluded')).toBeNull();
    act(() => {
        setRepositoryFilter(login, 'Acme', []);
        setRepositoryFilter(login, 'Second', []);
    });
    expect(await screen.findByText(/Choose repositories in Settings/)).toBeVisible();
    expect(screen.queryByText('Second change')).toBeNull();
    act(() => setRepositoryFilter(login, 'Acme', null));
    expect(await screen.findByText('Excluded')).toBeVisible();
    expect(screen.queryByText('Second change')).toBeNull();
});
