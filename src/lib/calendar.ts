import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import {
    getCachedListSnapshot,
    invalidateCachedList,
    readCachedList,
    subscribeCachedList,
    useCachedList,
} from './listCache';

export interface CalendarEvent {
    id: string;
    title: string;
    start: string;
    end: string;
    allDay: boolean;
    calendar: string;
    account: string;
    meetingUrl: string | null;
    eventUrl: string | null;
}

interface Agenda {
    events: CalendarEvent[];
    warnings: string[];
}

export function calendarDate(value: string, allDay: boolean) {
    // Google sends all-day dates without a time zone. Preserve their local civil day.
    return new Date(allDay ? `${value}T00:00:00` : value);
}

const accountsKey = 'calendar:accounts';
const agendaKey = (email: string) => `calendar:agenda:${email}`;
const noAccounts: string[] = [];
const listAccounts = () => invoke<string[]>('list_calendar_accounts');

function loadAgenda(email: string) {
    if (!getCachedListSnapshot<string[]>(accountsKey).data?.includes(email)) {
        throw new Error('Google account disconnected.');
    }
    return invoke<Agenda>('list_calendar_agenda', { email });
}

// Agenda entries have independent lifetimes: a failing or slow account must
// not delay another account's events in the combined meeting list.
function useAgendas(emails: string[]) {
    const subscribe = useCallback(
        (notify: () => void) => {
            const stops = emails.map((email) =>
                subscribeCachedList(agendaKey(email), () => loadAgenda(email), notify),
            );
            return () => {
                for (const stop of stops) stop();
            };
        },
        [emails],
    );
    const snapshot = useMemo(() => {
        let previous: ReturnType<typeof getCachedListSnapshot<Agenda>>[] = [];
        return () => {
            const current = emails.map((email) => getCachedListSnapshot<Agenda>(agendaKey(email)));
            if (
                current.length !== previous.length ||
                current.some((entry, index) => entry !== previous[index])
            ) {
                previous = current;
            }
            return previous;
        };
    }, [emails]);
    return useSyncExternalStore(subscribe, snapshot);
}

export function useCalendar(withEvents: boolean) {
    const {
        data: accounts,
        loading: loadingAccounts,
        error: accountsError,
        refresh: refreshAccounts,
    } = useCachedList(accountsKey, listAccounts);
    const emails = withEvents && accounts ? accounts : noAccounts;
    const results = useAgendas(emails);
    const [accountError, setAccountError] = useState('');
    const [pending, setPending] = useState<
        'connect_calendar_account' | 'disconnect_calendar_account' | null
    >(null);
    useEffect(() => {
        const stop = listen(
            'jump-station:calendar-accounts-changed',
            () => void refreshAccounts(),
        ).catch(() => undefined);
        return () => {
            void stop.then((unlisten) => unlisten?.());
        };
    }, [refreshAccounts]);

    async function refresh() {
        setAccountError('');
        try {
            const current = await readCachedList(accountsKey, listAccounts, true);
            if (withEvents) {
                await Promise.allSettled(
                    current.map((email) =>
                        readCachedList(agendaKey(email), () => loadAgenda(email), true),
                    ),
                );
            }
        } catch (err) {
            setAccountError(String(err));
        }
    }

    async function changeAccount(
        command: 'connect_calendar_account' | 'disconnect_calendar_account',
        email?: string,
    ) {
        setPending(command);
        setAccountError('');
        try {
            const connected = await invoke<string | null>(command, email ? { email } : undefined);
            const affected = connected || email;
            try {
                await refreshAccounts();
            } finally {
                if (affected) invalidateCachedList(agendaKey(affected));
            }
        } catch (err) {
            setAccountError(String(err));
        } finally {
            setPending(null);
        }
    }

    const agendas: Record<string, Agenda> = {};
    for (const [i, email] of emails.entries()) {
        const entry = results[i];
        if (!entry) continue;
        const agenda = entry.data ?? { events: [], warnings: [] };
        agendas[email] = entry.error
            ? { ...agenda, warnings: [...agenda.warnings, entry.error] }
            : agenda;
    }

    return {
        accounts,
        agendas,
        loading: loadingAccounts || results.some((entry) => entry.loading),
        initialLoading:
            (accounts === null && loadingAccounts) ||
            results.some((entry) => entry.data === null && entry.loading),
        error: accountError || accountsError,
        busy: pending !== null,
        connecting: pending === 'connect_calendar_account',
        refresh,
        connect: (email?: string) => changeAccount('connect_calendar_account', email),
        disconnect: (email: string) => changeAccount('disconnect_calendar_account', email),
    };
}
