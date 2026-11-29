import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight, CalendarDays, Plus, RefreshCw, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type CalendarEvent, calendarDate, useCalendar } from '../lib/calendar';
import { HomeWidgetActions } from './HomeWidgetActions';
import '../styles/calendar.css';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
});

function dayLabel(date: Date, now: number) {
    const today = new Date(now);
    if (date.toDateString() === today.toDateString()) return 'Today';
    today.setDate(today.getDate() + 1);
    return date.toDateString() === today.toDateString() ? 'Tomorrow' : dayFormat.format(date);
}

function RefreshButton({
    refresh,
    disabled,
    accounts = false,
}: { refresh: () => Promise<void>; disabled: boolean; accounts?: boolean }) {
    const label = accounts ? 'Refresh calendar accounts' : 'Refresh calendar';
    return (
        <button
            type="button"
            className="calendar-icon"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={() => void refresh()}
        >
            <RefreshCw size={15} aria-hidden="true" />
        </button>
    );
}

function AccountButton({
    busy,
    onAdd,
    iconOnly = false,
}: { busy: boolean; onAdd: () => void; iconOnly?: boolean }) {
    return (
        <button
            type="button"
            className={iconOnly ? 'calendar-icon' : 'calendar-add'}
            onClick={onAdd}
            disabled={busy}
            aria-label="Add Google account"
            title="Add Google account"
        >
            <Plus size={16} aria-hidden="true" />
            {!iconOnly && (busy ? 'Connecting…' : 'Add Google account')}
        </button>
    );
}

export function GoogleAccountsSettings() {
    const { accounts, busy, connecting, loading, error, refresh, connect, disconnect } =
        useCalendar(false);
    return (
        <section
            className="settings-section calendar-settings"
            aria-label="Google Calendar accounts"
        >
            <div className="settings-section-head">
                <h2>
                    <CalendarDays size={17} aria-hidden="true" /> Google Calendar accounts
                </h2>
                <span className="calendar-tools">
                    <RefreshButton accounts disabled={loading || busy} refresh={refresh} />
                    <AccountButton busy={busy} onAdd={() => void connect()} />
                </span>
            </div>
            {error && (
                <p role="alert" className="calendar-error">
                    {error}{' '}
                    <button type="button" onClick={() => void refresh()}>
                        Retry
                    </button>
                </p>
            )}
            {accounts?.length === 0 && (
                <p className="settings-status">No Google accounts connected.</p>
            )}
            {accounts === null && !error && <p className="settings-status">Loading accounts…</p>}
            {!!accounts?.length && (
                <ul className="connections-list">
                    {accounts.map((email) => (
                        <li key={email} className="connection-card connection-row">
                            <strong>{email}</strong>
                            <button
                                type="button"
                                className="settings-danger"
                                aria-label={`Disconnect ${email}`}
                                disabled={busy}
                                onClick={() => void disconnect(email)}
                            >
                                Disconnect
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {busy && (
                <output className="settings-status">
                    {connecting
                        ? 'Finish signing in in your browser, then reopen Jump Station from the menu bar.'
                        : 'Disconnecting account…'}
                </output>
            )}
        </section>
    );
}

function EventRow({
    event,
    now,
    onOpen,
}: {
    event: CalendarEvent;
    now: number;
    onOpen: (url: string) => void;
}) {
    const start = calendarDate(event.start, event.allDay);
    const end = calendarDate(event.end, event.allDay);
    const live = !event.allDay && start.getTime() <= now && end.getTime() > now;
    const url = event.meetingUrl || event.eventUrl;
    const content = (
        <>
            <span className="calendar-event-time">
                {live && <span className="calendar-live">Now</span>}
                <time dateTime={event.start}>
                    {event.allDay ? 'All day' : timeFormat.format(start)}
                </time>
                {!event.allDay && !live && <small>{timeFormat.format(end)}</small>}
            </span>
            <span className="calendar-event-details">
                <strong>{event.title}</strong>
                <small title={`${event.calendar} · ${event.account}`}>{event.account}</small>
                {event.calendar && event.account !== event.calendar && (
                    <small className="calendar-source">{event.calendar}</small>
                )}
            </span>
            {event.meetingUrl ? (
                <span className="calendar-join">
                    <Video size={14} aria-hidden="true" />
                    Join
                </span>
            ) : (
                event.eventUrl && (
                    <ArrowUpRight size={15} className="calendar-external" aria-hidden="true" />
                )
            )}
        </>
    );
    return (
        <li className={`calendar-event${live ? ' calendar-event--live' : ''}`}>
            {url ? (
                <button
                    type="button"
                    className="calendar-event-action calendar-row"
                    aria-label={`${(event.meetingUrl ? 'Join ' : 'Open ') + event.title} · ${event.account}`}
                    onClick={() => onOpen(url)}
                >
                    {content}
                </button>
            ) : (
                <div className="calendar-row">{content}</div>
            )}
        </li>
    );
}

export function CalendarPanel({
    compact = false,
    onOpened,
}: { compact?: boolean; onOpened?: () => void }) {
    const { accounts, agendas, busy, loading, initialLoading, error, refresh, connect } =
        useCalendar(true);
    const [openError, setOpenError] = useState('');
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const tick = () => setNow(Date.now());
        const timer = window.setInterval(tick, 30_000);
        window.addEventListener('focus', tick);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', tick);
        };
    }, []);
    async function openEvent(url: string) {
        setOpenError('');
        try {
            await invoke('open_calendar_url', { url });
            onOpened?.();
        } catch (err) {
            setOpenError(String(err));
        }
    }
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const events = Object.values(agendas)
        .flatMap((agenda) => agenda.events)
        .filter((event) => calendarDate(event.end, event.allDay).getTime() > now)
        .sort(
            (a, b) =>
                calendarDate(a.start, a.allDay).getTime() -
                    calendarDate(b.start, b.allDay).getTime() || a.title.localeCompare(b.title),
        );
    const visible = compact ? events.filter((event) => event.meetingUrl).slice(0, 3) : events;
    const groups = new Map<number, CalendarEvent[]>();
    for (const event of visible) {
        const date = calendarDate(event.start, event.allDay);
        const day = Math.max(today.getTime(), date.setHours(0, 0, 0, 0));
        const group = groups.get(day);
        if (group) group.push(event);
        else groups.set(day, [event]);
    }
    const warnings = Object.entries(agendas).flatMap(([email, agenda]) =>
        agenda.warnings.map((message) => ({ email, message })),
    );
    return (
        <section
            className={
                compact ? 'calendar-panel calendar-panel--compact' : 'panel-content calendar-panel'
            }
            aria-label="Calendar agenda"
        >
            {!compact && (
                <header className="calendar-toolbar">
                    <div>
                        <h2>Agenda</h2>
                        <small>Next 7 days</small>
                    </div>
                    <span className="calendar-tools">
                        <RefreshButton refresh={refresh} disabled={loading || busy} />
                        {!!accounts?.length && (
                            <AccountButton busy={busy} iconOnly onAdd={() => void connect()} />
                        )}
                    </span>
                </header>
            )}
            <div className="calendar-scroll">
                {(error || openError) && (
                    <p role="alert" className="calendar-error">
                        {openError || error}
                    </p>
                )}
                {warnings.map(({ email, message }) => (
                    <p key={email + message} className="calendar-error" role="alert">
                        <strong>{email}</strong> {message}
                        {/\breconnect\b|\bconnect\b.*\bagain\b/i.test(message) && (
                            <button
                                className="calendar-reconnect"
                                type="button"
                                disabled={busy}
                                aria-label={`Reconnect ${email}`}
                                onClick={() => void connect(email)}
                            >
                                Reconnect
                            </button>
                        )}
                    </p>
                ))}
                {busy && (
                    <output className="calendar-status">
                        Finish signing in in your browser, then reopen Jump Station from the menu
                        bar.
                    </output>
                )}
                {accounts?.length === 0 ? (
                    <div className="calendar-empty">
                        {!compact && <CalendarDays size={24} aria-hidden="true" />}
                        <p>No Google accounts connected.</p>
                        <AccountButton busy={busy} onAdd={() => void connect()} />
                    </div>
                ) : !visible.length && initialLoading ? (
                    <output className="calendar-status">Loading agenda…</output>
                ) : (
                    !visible.length &&
                    !error &&
                    !warnings.length && (
                        <p className="calendar-status">
                            No upcoming {compact ? 'meetings' : 'events'} this week.
                        </p>
                    )
                )}
                {[...groups].map(([day, items]) => (
                    <div className="calendar-day" key={day}>
                        <h3>{dayLabel(new Date(day), now)}</h3>
                        <ul>
                            {items.map((event) => (
                                <EventRow
                                    key={JSON.stringify([event.account, event.calendar, event.id])}
                                    event={event}
                                    now={now}
                                    onOpen={(url) => void openEvent(url)}
                                />
                            ))}
                        </ul>
                    </div>
                ))}
            </div>
            {compact && (
                <HomeWidgetActions>
                    <RefreshButton refresh={refresh} disabled={loading || busy} />
                </HomeWidgetActions>
            )}
        </section>
    );
}
