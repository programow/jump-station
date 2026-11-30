import { invoke } from '@tauri-apps/api/core';
import { ask } from '@tauri-apps/plugin-dialog';
import { check } from '@tauri-apps/plugin-updater';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { getAppState, setAppState } from './lib/settings';

const native = vi.hoisted(() => ({
    close: vi.fn(async () => {}),
    listen: vi.fn(async () => () => {}),
    isVisible: vi.fn(async () => true),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => native }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => false) }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '0.1.1') }));
vi.mock('./lib/githubApproval', () => ({ useGitHubAutoApproval: () => {} }));
vi.mock('./components/GitHubSettings', () => ({
    GitHubSettings: () => <button type="button">Select organizations</button>,
}));
vi.mock('./components/PullRequestsPanel', () => ({
    PullRequestsPanel: () => <button type="button">Open PR</button>,
}));
vi.mock('./components/CalendarPanel', () => ({
    CalendarPanel: () => <button type="button">Join meeting</button>,
    GoogleAccountsSettings: () => <button type="button">Connect Google</button>,
}));
vi.mock('./components/MusicPanel', () => ({
    MusicPanel: () => <button type="button">Play music</button>,
    MusicProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./components/AuthenticatorPanel', () => ({
    AuthenticatorPanel: () => <button type="button">Copy code</button>,
}));
vi.mock('./components/BluetoothPanel', () => ({ BluetoothPanel: () => null }));

beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
});
afterEach(cleanup);
it('offers the default shortcut before GitHub and Google, remembers completion and reopens settings', async () => {
    const first = render(<App />);
    expect(await screen.findByRole('heading', { name: 'Keyboard shortcut' })).toBeVisible();
    await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('set_shortcut', { combo: 'Super+Shift+KeyX' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Select organizations' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Connect Google' });
    fireEvent.click(screen.getByRole('button', { name: 'Open Jump Station' }));
    await screen.findByRole('main', { name: 'Home' });
    first.unmount();
    render(<App />);
    await screen.findByRole('main', { name: 'Home' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('button', { name: 'Select organizations' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect Google' })).toBeVisible();
});
it('cycles standalone pages and moves keyboard focus into Home widgets', async () => {
    await setAppState('onboarded', '1');
    render(<App />);
    await screen.findByRole('main', { name: 'Home' });
    const nav = screen.getByRole('navigation', { name: 'Overlay sections' });
    expect(within(nav).queryByRole('button', { name: /^(Git|Linear|Tasks)$/ })).toBeNull();
    fireEvent.keyDown(window, { key: 'w' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy code' })).toHaveFocus());
    fireEvent.keyDown(window, { key: 'w' });
    expect(screen.getByRole('button', { name: 'Open PR' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByRole('main', { name: 'Pull requests' })).toBeVisible();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('main', { name: 'Home' })).toBeVisible();
});

it('routes Escape and the close button through the native close handler', async () => {
    await setAppState('onboarded', '1');
    render(<App />);
    const close = await screen.findByRole('button', { name: 'Close centered overlay' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(native.close).toHaveBeenCalledTimes(1);
    fireEvent.click(close);
    expect(native.close).toHaveBeenCalledTimes(2);
});

it('allows another shortcut when the default is taken and restores it at the next launch', async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error('This shortcut is already in use.'));
    const first = render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('already in use');
    const capture = screen.getByRole('button', { name: 'Change Open Jump Station shortcut' });
    fireEvent.click(capture);
    fireEvent.keyDown(capture, { key: 'j', code: 'KeyJ', metaKey: true, shiftKey: true });
    await waitFor(() => expect(capture).toHaveTextContent('J'));
    expect(await getAppState('shortcut')).toBe('Super+Shift+KeyJ');
    expect(screen.queryByRole('alert')).toBeNull();
    first.unmount();
    render(<App />);
    await screen.findByRole('heading', { name: 'Keyboard shortcut' });
    await waitFor(() =>
        expect(invoke).toHaveBeenLastCalledWith('set_shortcut', { combo: 'Super+Shift+KeyJ' }),
    );
});

it('lets Settings disable startup checks, check manually, and confirm installation', async () => {
    await setAppState('onboarded', '1');
    const first = render(<App />);
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(
        await screen.findByRole('checkbox', { name: 'Check automatically at startup' }),
    );
    expect(await getAppState('auto-check-updates')).toBe('0');
    first.unmount();
    render(<App />);
    await screen.findByRole('main', { name: 'Home' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(
        await screen.findByRole('checkbox', { name: 'Check automatically at startup' }),
    ).not.toBeChecked();
    expect(check).toHaveBeenCalledTimes(1);
    const pending = {
        version: '0.2.0',
        downloadAndInstall: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
    };
    vi.mocked(check).mockResolvedValueOnce(pending as unknown as Awaited<ReturnType<typeof check>>);
    const version = within(screen.getByRole('region', { name: 'Version' }));
    expect(await version.findByText('Installed version: 0.1.1')).toBeVisible();
    const manualCheck = version.getByRole('button', { name: 'Check for updates' });
    fireEvent.click(manualCheck);
    const install = await screen.findByRole('button', { name: 'Install & restart' });
    expect(manualCheck).toBeEnabled();
    fireEvent.click(install);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(pending.downloadAndInstall).not.toHaveBeenCalled();
    vi.mocked(ask).mockResolvedValueOnce(true);
    fireEvent.click(install);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('restart_app'));
    expect(pending.downloadAndInstall).toHaveBeenCalledOnce();
});
