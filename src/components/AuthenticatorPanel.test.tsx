import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthenticatorPanel } from './AuthenticatorPanel';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), ask: vi.fn() }));

const focus = vi.hoisted(() => ({ window: vi.fn(), webview: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setFocus: focus.window }) }));
vi.mock('@tauri-apps/api/webview', () => ({
    getCurrentWebview: () => ({ setFocus: focus.webview }),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('imports selected screenshots, reports multi-page progress and displays the saved accounts', async () => {
    vi.mocked(open).mockResolvedValue(['page.png']);
    vi.mocked(invoke)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce({ kind: 'file' })
        .mockResolvedValueOnce({ added: 1, duplicates: 0, parts: ['1 of 2'] })
        .mockResolvedValueOnce([
            {
                id: 'one',
                issuer: 'Example',
                name: 'alice',
                code: '012345',
                expires: null,
                counter: '0',
            },
        ]);
    render(<AuthenticatorPanel />);
    await screen.findByText('No accounts yet.');
    const importButton = screen.getByRole('button', { name: 'Import QR code' });
    expect(importButton).toHaveTextContent(/^$/);
    await userEvent.click(importButton);
    expect(invoke).toHaveBeenCalledWith('authenticator_import', { paths: ['page.png'] });
    expect(await screen.findByText('012 345')).toBeInTheDocument();
    expect(screen.getByText('1 saved account')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Saved accounts' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByText(/Google export pages: 1 of 2/)).toBeInTheDocument();
});

it('imports QR images by keyboard from empty Home and replaces the button with codes', async () => {
    const user = userEvent.setup();
    const paths = ['page-1.png', 'page-2.jpg'];
    vi.mocked(open).mockResolvedValue(paths);
    vi.mocked(invoke)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce({ kind: 'file' })
        .mockResolvedValueOnce({ added: 1, duplicates: 0, parts: [] })
        .mockResolvedValueOnce([{ id: 'one', label: 'Example', code: '012345', expires: null }]);
    render(<AuthenticatorPanel preview />);
    const button = await screen.findByRole('button', { name: 'Import QR code' });
    expect(screen.queryByRole('button', { name: 'Show codes' })).toBeNull();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledWith(
        expect.objectContaining({
            multiple: true,
            filters: [{ name: 'QR screenshots', extensions: ['png', 'jpg', 'jpeg'] }],
        }),
    );
    expect(invoke).toHaveBeenCalledWith('authenticator_import', { paths });
    expect(await screen.findByRole('button', { name: 'Copy code for Example' })).toHaveTextContent(
        '••• •••',
    );
    expect(invoke).toHaveBeenLastCalledWith('authenticator_codes', { limit: 5 });
    expect(screen.queryByRole('button', { name: 'Import QR code' })).toBeNull();
});

it.each([true, false])(
    'imports a camera scan and handles cancellation and denial (preview=%s)',
    async (preview) => {
        const user = userEvent.setup();
        vi.mocked(invoke)
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce({ kind: 'cancelled' })
            .mockRejectedValueOnce('Camera access denied.')
            .mockResolvedValueOnce({
                kind: 'imported',
                report: { added: 1, duplicates: 0, parts: ['1 of 2'] },
            })
            .mockResolvedValueOnce([{ id: 'one', label: 'Work', code: '012345', expires: null }]);
        render(<AuthenticatorPanel preview={preview} />);
        const scan = await screen.findByRole('button', { name: 'Import QR code' });
        await user.click(scan);
        expect(invoke).toHaveBeenLastCalledWith('authenticator_scan_camera');
        expect(screen.queryByRole('status')).toBeNull();
        await user.click(scan);
        expect(await screen.findByRole('status')).toHaveTextContent('Camera access denied.');
        await user.click(scan);
        expect(await screen.findByText(preview ? '••• •••' : '012 345')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('Google export pages: 1 of 2');
        expect(open).not.toHaveBeenCalled();
    },
);

it('keeps the Home import available after cancellation or an unreadable QR', async () => {
    const user = userEvent.setup();
    vi.mocked(open).mockResolvedValueOnce(null).mockResolvedValueOnce(['angled.jpg']);
    vi.mocked(invoke)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce({ kind: 'file' })
        .mockResolvedValueOnce({ kind: 'file' })
        .mockRejectedValueOnce('Unreadable QR.');
    render(<AuthenticatorPanel preview />);
    const button = await screen.findByRole('button', { name: 'Import QR code' });
    await user.click(button);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
    await user.click(button);
    expect(await screen.findByRole('status')).toHaveTextContent('Unreadable QR.');
    expect(button).toBeEnabled();
});

it('copies the centered code and edits the account label through its actions', async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue([
        {
            id: 'one',
            issuer: 'Example',
            name: 'alice',
            label: 'Example',
            code: '012345',
            expires: Math.floor(Date.now() / 1000) + 15,
            period: 30,
            counter: null,
        },
    ]);
    render(<AuthenticatorPanel />);
    const code = await screen.findByRole('button', { name: 'Copy code for Example' });
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await user.click(code);
    expect(await navigator.clipboard.readText()).toBe('012345');
    const feedback = screen.getByRole('status');
    expect(feedback).toHaveTextContent('Copied');
    expect(feedback).toHaveClass('auth-copy-feedback');
    fireEvent.animationEnd(feedback);
    expect(screen.queryByRole('status')).toBeNull();

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('Clipboard denied'));
    fireEvent.click(code, { detail: 1, clientX: 60, clientY: 75 });
    const failure = await screen.findByText('Copy failed');
    expect(failure.style.left).toBe('70px');
    expect(screen.queryByText('Copied')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for Example' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(focus.window).toHaveBeenCalledOnce();
    expect(focus.webview).toHaveBeenCalledOnce();
    expect(await screen.findByRole('textbox', { name: 'Account label' })).toHaveFocus();
    await user.keyboard('Example work{Enter}');
    expect(invoke).toHaveBeenCalledWith('authenticator_rename', {
        id: 'one',
        label: 'Example work',
    });
});

it('moves a dragged card after the target and refreshes the persisted order', async () => {
    const accounts = ['First', 'Second'].map((label) => ({
        id: label,
        label,
        name: label,
        issuer: '',
        code: '012345',
        period: 60,
        expires: null,
        counter: '0',
    }));
    vi.mocked(invoke)
        .mockResolvedValueOnce(accounts)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([...accounts].reverse());
    render(<AuthenticatorPanel />);
    const handle = await screen.findByRole('button', { name: 'Reorder First' });
    const target = screen.getByRole('button', { name: 'Reorder Second' }).closest('li');
    if (!target) throw new Error('Missing target card');
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn() };
    fireEvent.dragStart(handle, { dataTransfer });
    for (const type of ['dragover', 'drop']) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 20 });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        fireEvent(target, event);
    }
    expect(invoke).toHaveBeenCalledWith('authenticator_move', {
        id: 'First',
        target: 'Second',
        after: true,
    });
    await waitFor(() => expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Second'));
    expect(screen.queryByRole('progressbar')).toBeNull();
});

it('fills the timer based on the account period', async () => {
    const now = Date.now();
    const expires = Math.floor(now / 1000) + 15;
    vi.mocked(invoke).mockResolvedValue([
        {
            id: 'one',
            label: 'Work',
            issuer: 'Work',
            name: 'alice',
            code: '012345',
            expires,
            period: 60,
            counter: null,
        },
    ]);
    render(<AuthenticatorPanel />);
    const bar = (await screen.findByRole('progressbar')) as HTMLProgressElement;
    expect(bar.value).toBeGreaterThanOrEqual(0.75);
    expect(bar.value).toBeLessThan(0.78);
});

it('shows only the first five saved accounts in order on Home and copies a code', async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue(
        Array.from({ length: 7 }, (_, i) => ({
            id: String(i),
            label: `Account ${i}`,
            name: 'Example',
            issuer: 'Demo',
            period: 30,
            code: `12345${i}`,
            counter: null,
            expires: Math.floor(Date.now() / 1000) + 30,
        })),
    );
    const onCopied = vi.fn();
    render(<AuthenticatorPanel preview onCopied={onCopied} />);
    const codes = await screen.findAllByRole('button', { name: /Copy code for Account/ });
    expect(invoke).toHaveBeenCalledWith('authenticator_codes', { limit: 5 });
    expect(codes.map((button) => button.getAttribute('aria-label'))).toEqual(
        [0, 1, 2, 3, 4].map((i) => `Copy code for Account ${i}`),
    );
    for (const [i, button] of codes.entries()) {
        expect(button).toHaveTextContent('••• •••');
        expect(button.outerHTML).not.toMatch(new RegExp(`123\\s?45${i}`));
    }
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('Denied'));
    await user.click(screen.getByRole('button', { name: 'Copy code for Account 1' }));
    expect(await screen.findByText('Copy failed')).toBeInTheDocument();
    expect(onCopied).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Copy code for Account 1' }));
    expect(onCopied).toHaveBeenCalledOnce();
    expect(await navigator.clipboard.readText()).toBe('123451');
    expect(screen.queryByRole('button', { name: 'Import QR code' })).toBeNull();
});

it('reveals and hides Home codes by keyboard and starts masked on the next visit', async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValue([
        { id: 'one', label: 'Work', code: '012345', expires: null },
        { id: 'two', label: 'Personal', code: '00000042', expires: null },
    ]);
    const view = render(<AuthenticatorPanel preview />);
    const toggle = await screen.findByRole('button', { name: 'Show codes' });
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('012 345')).toBeVisible();
    expect(screen.getByText('0000 0042')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Hide codes' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByText('••• •••')).toHaveLength(2);
    await user.keyboard('{Enter}');
    view.unmount();
    render(<AuthenticatorPanel preview />);
    expect(await screen.findAllByText('••• •••')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Show codes' })).toBeVisible();
});
