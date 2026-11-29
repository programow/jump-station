import { invoke } from '@tauri-apps/api/core';
import {
    ArrowUpRight,
    AudioLines,
    Bluetooth,
    CalendarDays,
    Fingerprint,
    GitPullRequest,
    House,
    Settings,
    X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { HomeWidgetActionTarget } from './HomeWidgetActions';
const calendarSection = {
    id: 'calendar',
    label: 'Calendar',
    icon: <CalendarDays size={16} />,
} as const;

const allPages = [
    { id: 'home', label: 'Home', icon: <House size={16} /> },
    { id: 'prs', label: 'Pull requests', icon: <GitPullRequest size={16} /> },
    calendarSection,
    { id: 'authenticator', label: 'Authenticator', icon: <Fingerprint size={17} /> },

    { id: 'music', label: 'Music', icon: <AudioLines size={17} /> },
    { id: 'bluetooth', label: 'Bluetooth', icon: <Bluetooth size={17} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={16} /> },
] as const;
type OverlayPage = (typeof allPages)[number];
export type OverlaySection = OverlayPage['id'];

export function getOverlayPages() {
    const bluetoothAvailable = navigator.platform.startsWith('Mac');
    return allPages.filter((page) => bluetoothAvailable || page.id !== 'bluetooth');
}

export function CenteredOverlay({
    section,
    pages,
    select,
    dismiss,

    children,
}: {
    section: OverlaySection;
    pages: readonly OverlayPage[];
    select: (page: OverlaySection) => void;
    dismiss: () => void;

    children: ReactNode;
}) {
    const page = pages.find((p) => p.id === section) ?? allPages[0];
    return (
        <div className="center-overlay">
            <div
                className="center-drag-strip"
                title="Drag to move overlay"
                onMouseDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    void invoke('start_dashboard_drag').catch(console.error);
                }}
            />
            <header className="center-toolbar">
                <nav className="center-nav" aria-label="Overlay sections">
                    {pages.map(({ id, label, icon }, index) => (
                        <button
                            type="button"
                            key={id}
                            aria-pressed={section === id}
                            tabIndex={section === id ? 0 : -1}
                            aria-label={label}
                            onClick={() => select(id)}
                            title={`${label} (${index + 1})`}
                        >
                            {icon}
                            <span>{label}</span>
                            <kbd>{index + 1}</kbd>
                        </button>
                    ))}
                </nav>

                <button
                    type="button"
                    className="center-close"
                    aria-label="Close centered overlay"
                    title="Close (Esc)"
                    onClick={dismiss}
                >
                    <X size={16} />
                </button>
            </header>
            <main className="center-main" key={section} aria-label={page.label}>
                {children}
            </main>
            <footer className="center-keys">
                <span title="Shift+Tab for the previous page">
                    <kbd>Tab</kbd>
                    <kbd>⇧Tab</kbd> Pages
                </span>
                {section === 'home' && (
                    <span title="Shift+W for the previous widget">
                        <kbd>W</kbd>
                        <kbd>⇧W</kbd> Widgets
                    </span>
                )}
                <span>
                    <kbd>↑↓</kbd>
                    <kbd>←→</kbd> Items
                </span>
                <span>
                    <kbd>Enter</kbd> Activate
                </span>
                <span>
                    <kbd>Space</kbd> Play / pause
                </span>
                {section === 'home' && (
                    <time>
                        {new Intl.DateTimeFormat(undefined, {
                            weekday: 'long',
                            month: 'short',
                            day: 'numeric',
                        }).format(new Date())}
                    </time>
                )}
                <span>
                    <kbd>esc</kbd> Close
                </span>
            </footer>
        </div>
    );
}

function HomeWidget({
    id,
    title,
    icon,
    children,
    onOpen,
}: {
    id: OverlaySection;
    title: string;
    icon: ReactNode;
    children: ReactNode;
    onOpen: () => void;
}) {
    const [actions, setActions] = useState<HTMLSpanElement | null>(null);
    return (
        <section aria-label={title} className={`home-widget widget-${id}`}>
            <header>
                <h2>
                    {icon}
                    {title}
                </h2>
                <div className="home-widget-actions">
                    <span className="home-widget-tools" ref={setActions} />
                    <button
                        type="button"
                        aria-label={`Open ${title}`}
                        title={`Open ${title}`}
                        onClick={onOpen}
                    >
                        <ArrowUpRight size={16} />
                    </button>
                </div>
            </header>
            <HomeWidgetActionTarget.Provider value={actions}>
                {children}
            </HomeWidgetActionTarget.Provider>
        </section>
    );
}

export function OverlayHome({
    auth,
    prs,
    calendar,
    music,
    select,
}: {
    auth: ReactNode;
    prs: ReactNode;
    calendar: ReactNode;
    music: ReactNode;
    select: (page: OverlaySection) => void;
}) {
    return (
        <div className="center-home">
            {(
                [
                    {
                        id: 'authenticator',
                        title: 'Authenticator',
                        icon: <Fingerprint />,
                        content: auth,
                    },
                    {
                        id: 'prs',
                        title: 'My pull requests',
                        icon: <GitPullRequest />,
                        content: prs,
                    },
                    {
                        id: 'calendar',
                        title: 'Upcoming meetings',
                        icon: calendarSection.icon,
                        content: calendar,
                    },
                    { id: 'music', title: 'Music', icon: <AudioLines />, content: music },
                ] as const
            ).map(({ id, title, icon, content }) => (
                <HomeWidget key={id} id={id} title={title} icon={icon} onOpen={() => select(id)}>
                    {content}
                </HomeWidget>
            ))}
        </div>
    );
}
