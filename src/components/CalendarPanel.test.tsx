import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invalidateCachedList } from '../lib/listCache';
import { CalendarPanel, GoogleAccountsSettings } from './CalendarPanel';

vi.mock('../lib/settings', () => ({
    DEFAULT_LIST_REFRESH_MINUTES: 10,
    LIST_REFRESH_CHANGED_EVENT: 'jump-station:list-refresh-changed',
    getListRefreshMinutes: vi.fn(async () => 10),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const account = 'one@example.com';
const other = 'two@example.com';
const event = {
    id: 'meeting',
    title: 'Design review',
    account,
    calendar: 'Product',
    start: '2026-11-27T10:00:00',
    end: '2026-11-27T10:30:00',
    allDay: false,
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
    eventUrl: 'https://calendar.google.com/event?eid=42',
};
const planning = {
    ...event,
    id: 'planning',
    title: 'Planning day',
    account: other,
    allDay: true,
    start: '2026-11-27',
    end: '2026-11-28',
    meetingUrl: null,
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockReset();
    for (const key of [
        'calendar:accounts',
        `calendar:agenda:${account}`,
        `calendar:agenda:${other}`,
    ]) {
        invalidateCachedList(key);
    }
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2026-11-27T10:05:00').getTime());
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

it('combines account agendas in local day order and opens the event when it has no meeting link', async () => {
    const user = userEvent.setup();
    const onOpened = vi.fn();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return [account, other];
        if (cmd === 'list_calendar_agenda') {
            return {
                events: [(args as { email: string }).email === account ? event : planning],
                warnings: [],
            };
        }
    });
    render(<CalendarPanel onOpened={onOpened} />);
    const open = await screen.findByRole('button', { name: /Open Planning day/ });
    const join = await screen.findByRole('button', { name: /Join Design review/ });
    expect(open.compareDocumentPosition(join) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(open).toHaveTextContent('All day');
    expect(open).toHaveTextContent(other);
    expect(join).toHaveTextContent(account);
    expect(join).toHaveTextContent('Now');
    await user.click(open);
    expect(invoke).toHaveBeenCalledWith('open_calendar_url', { url: planning.eventUrl });
    expect(onOpened).toHaveBeenCalledOnce();
});

it('keeps a working account visible if another account needs to reconnect', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return [account, other];
        if ((args as { email: string }).email === other) throw new Error('Reconnect this account.');
        return { events: [event], warnings: [] };
    });
    render(<CalendarPanel />);
    expect(await screen.findByText(event.title)).toBeVisible();
    expect(await screen.findByRole('alert')).toHaveTextContent(other);
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnect');
    expect(screen.getByRole('button', { name: `Reconnect ${other}` })).toBeEnabled();
});

it('prioritizes meetings on Home and dismisses the overlay only after a successful launch', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const onOpened = vi.fn();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'list_calendar_accounts') return [account];
        if (cmd === 'list_calendar_agenda') return { events: [planning, event], warnings: [] };
        if (cmd === 'open_calendar_url' && ++attempts === 1) throw new Error('Browser unavailable');
    });
    render(<CalendarPanel compact onOpened={onOpened} />);
    const join = await screen.findByRole('button', { name: /Join Design review/ });
    expect(screen.getAllByRole('button')[0]).toBe(join);
    join.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Browser unavailable');
    expect(onOpened).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(invoke).toHaveBeenCalledWith('open_calendar_url', { url: event.meetingUrl });
    expect(onOpened).toHaveBeenCalledOnce();
});

it('ignores a disconnected account’s outstanding fetch after the account list changes', async () => {
    let accounts = [account, other];
    let resolveOther!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
        resolveOther = resolve;
    });
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return accounts;
        if ((args as { email: string }).email === other) return pending;
        return { events: [event], warnings: [] };
    });
    render(<CalendarPanel />);
    await screen.findByText(event.title);
    accounts = [account];
    const changed = vi
        .mocked(listen)
        .mock.calls.find(([name]) => name === 'jump-station:calendar-accounts-changed')?.[1];
    if (!changed) throw new Error('Missing account change listener');
    await act(async () => {
        changed({ id: 1, event: 'jump-station:calendar-accounts-changed', payload: null });
    });
    await act(async () => {
        resolveOther({ events: [planning], warnings: [] });
    });
    expect(screen.queryByText(planning.title)).toBeNull();
    expect(screen.getByText(event.title)).toBeVisible();
});

it('adds and disconnects accounts from settings without loading event data', async () => {
    const user = userEvent.setup();
    let accounts = [account];
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return accounts;
        if (cmd === 'connect_calendar_account') accounts = [...accounts, other];
        if (cmd === 'disconnect_calendar_account')
            accounts = accounts.filter((email) => email !== (args as { email: string }).email);
    });
    render(<GoogleAccountsSettings />);
    expect(await screen.findByText(account)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Add Google account/ }));
    await user.click(await screen.findByRole('button', { name: `Disconnect ${other}` }));
    await waitFor(() => expect(screen.queryByText(other)).toBeNull());
    expect(screen.getByText(account)).toBeVisible();
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === 'list_calendar_agenda')).toBe(
        false,
    );
});

it('removes an ended meeting on focus without making the user refresh the page', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) =>
        cmd === 'list_calendar_accounts' ? [account] : { events: [event], warnings: [] },
    );
    render(<CalendarPanel compact />);
    await screen.findByRole('button', { name: /Join Design review/ });
    vi.mocked(Date.now).mockReturnValue(new Date('2026-11-27T10:31:00').getTime());
    await act(async () => {
        window.dispatchEvent(new Event('focus'));
    });
    expect(screen.queryByRole('button', { name: /Join Design review/ })).toBeNull();
    expect(await screen.findByText(/No upcoming meetings/)).toBeVisible();
});

it('keeps all-day events without a join link out of the Home meeting widget', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) =>
        cmd === 'list_calendar_accounts' ? [other] : { events: [planning], warnings: [] },
    );
    render(<CalendarPanel compact />);
    expect(await screen.findByText('No upcoming meetings this week.')).toBeVisible();
    expect(screen.queryByText(planning.title)).toBeNull();
});

it('shares agendas between Home and Calendar and refreshes both connected accounts on demand', async () => {
    const user = userEvent.setup();
    let version = 1;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return [account, other];
        if (cmd === 'list_calendar_agenda') {
            const email = (args as { email: string }).email;
            return {
                events: [{ ...event, account: email, title: `Meeting ${version} for ${email}` }],
                warnings: [],
            };
        }
    });
    const first = render(<CalendarPanel />);
    await screen.findByText(`Meeting 1 for ${other}`);
    first.unmount();
    version++;
    render(<CalendarPanel compact />);
    expect(await screen.findByText(`Meeting 1 for ${account}`)).toBeVisible();
    const fetches = () =>
        vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'list_calendar_agenda');
    expect(fetches()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Refresh calendar' }));
    expect(await screen.findByText(`Meeting 2 for ${other}`)).toBeVisible();
    expect(screen.getByText(`Meeting 2 for ${account}`)).toBeVisible();
    expect(fetches()).toHaveLength(4);
});

it('keeps the last good agenda when its account refresh fails', async () => {
    const user = userEvent.setup();
    let failed = false;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'list_calendar_accounts') return [account];
        if (cmd === 'list_calendar_agenda' && failed) throw new Error('Calendar offline');
        return { events: [event], warnings: [] };
    });
    render(<CalendarPanel />);
    await screen.findByText(event.title);
    failed = true;
    await user.click(screen.getByRole('button', { name: 'Refresh calendar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Calendar offline');
    expect(screen.getByText(event.title)).toBeVisible();
});

it('reloads only the reconnected account and clears its stale warning', async () => {
    const user = userEvent.setup();
    let connected = false;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_calendar_accounts') return [account, other];
        if (cmd === 'connect_calendar_account') {
            connected = true;
            return other;
        }
        if (cmd === 'list_calendar_agenda') {
            if ((args as { email: string }).email === account)
                return { events: [event], warnings: [] };
            if (!connected) throw new Error('Reconnect this account.');
            return { events: [planning], warnings: [] };
        }
    });
    render(<CalendarPanel />);
    await user.click(await screen.findByRole('button', { name: `Reconnect ${other}` }));
    expect(await screen.findByText(planning.title)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
        vi
            .mocked(invoke)
            .mock.calls.filter(
                ([cmd, args]) =>
                    cmd === 'list_calendar_agenda' && (args as { email: string }).email === account,
            ),
    ).toHaveLength(1);
});

it('finishes a pending browser sign-in after leaving onboarding and refreshes the mounted agenda', async () => {
    const user = userEvent.setup();
    let accounts: string[] = [];
    let finish!: () => void;
    const browser = new Promise<void>((resolve) => {
        finish = resolve;
    });
    vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'list_calendar_accounts') return accounts;
        if (cmd === 'connect_calendar_account') {
            await browser;
            accounts = [account];
            return account;
        }
        if (cmd === 'list_calendar_agenda') return { events: [event], warnings: [] };
    });
    const settings = render(<GoogleAccountsSettings />);
    await screen.findByText('No Google accounts connected.');
    await user.click(screen.getByRole('button', { name: 'Add Google account' }));
    expect(await screen.findByText(/reopen Jump Station from the menu bar/)).toBeVisible();
    settings.unmount();
    render(<CalendarPanel compact />);
    await screen.findByText('No Google accounts connected.');
    await act(async () => finish());
    expect(await screen.findByRole('button', { name: /Join Design review/ })).toBeVisible();
    expect(
        vi.mocked(invoke).mock.calls.filter(([name]) => name === 'connect_calendar_account'),
    ).toHaveLength(1);
});
