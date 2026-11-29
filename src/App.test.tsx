import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { setAppState } from './lib/settings';

const native = vi.hoisted(() => ({
    hide: vi.fn(async () => {}),
    listen: vi.fn(async () => () => {}),
    isVisible: vi.fn(async () => true),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => native }));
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
it('takes a new user from org setup through Google, remembers completion and reopens settings', async () => {
    const first = render(<App />);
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
