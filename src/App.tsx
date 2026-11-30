import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthenticatorPanel } from './components/AuthenticatorPanel';
import { BluetoothPanel } from './components/BluetoothPanel';
import { CalendarPanel } from './components/CalendarPanel';
import {
    CenteredOverlay,
    OverlayHome,
    type OverlaySection,
    getOverlayPages,
} from './components/CenteredOverlay';
import { MusicPanel, MusicProvider } from './components/MusicPanel';
import { Onboarding, Preferences, SETUP_STEP_KEY } from './components/Preferences';
import { PullRequestsPanel } from './components/PullRequestsPanel';
import { UpdateBanner } from './components/Updates';
import { useUpdater } from './hooks/useUpdater';
import { useGitHubAutoApproval } from './lib/githubApproval';
import { navigateOverlayItems } from './lib/overlayNavigation';
import { getAppState, setAppState } from './lib/settings';

const defaultShortcut = 'Super+Shift+KeyX';
function focusTab() {
    requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>('.center-nav [aria-pressed="true"]')?.focus(),
    );
}

export function App() {
    useGitHubAutoApproval();
    const pages = useMemo(getOverlayPages, []);
    const [section, setSection] = useState<OverlaySection>('home');
    const [setup, setSetup] = useState<boolean | null>(null);
    const [visible, setVisible] = useState(true);
    const [shortcut, setShortcut] = useState(defaultShortcut);
    const [shortcutError, setShortcutError] = useState<string | null>(null);
    useEffect(() => {
        void getAppState('onboarded').then((value) => setSetup(value !== '1'));
        void getAppState('shortcut').then(async (saved) => {
            const combo = saved ?? defaultShortcut;
            setShortcut(combo);
            try {
                await invoke('set_shortcut', { combo });
            } catch (err) {
                setShortcutError(String(err));
            }
        });
        const window = getCurrentWindow();
        let disposed = false;
        let received = false;
        const update = (shown: boolean) => {
            if (disposed) return;
            setVisible(shown);
            // A browser sign-in can hide the panel; return to the account controls afterward.
            if (shown) {
                setSection((current) => (current === 'settings' ? 'settings' : 'home'));
                focusTab();
            }
        };
        const listening = window.listen<boolean>('jump-station:visible', (event) => {
            received = true;
            update(event.payload);
        });
        void listening.then(async () => {
            const shown = await window.isVisible();
            if (!received) update(shown);
        });
        return () => {
            disposed = true;
            void listening.then((stop) => stop());
        };
    }, []);
    const updater = useUpdater();
    const { checkForUpdates, status: updateStatus } = updater;
    const [automatic, setAutomatic] = useState<boolean | null>(null);
    const checkedAtLaunch = useRef(false);
    const [updateError, setUpdateError] = useState('');
    useEffect(() => {
        void getAppState('auto-check-updates').then((value) => setAutomatic(value !== '0'));
    }, []);
    useEffect(() => {
        if (setup !== false || automatic === null || checkedAtLaunch.current) return;
        checkedAtLaunch.current = true;
        if (automatic) void checkForUpdates();
    }, [setup, automatic, checkForUpdates]);
    useEffect(() => {
        if (updateStatus.kind !== 'error') {
            setUpdateError('');
            return;
        }
        setUpdateError(updateStatus.message);
        const timer = setTimeout(() => setUpdateError(''), 6000);
        return () => clearTimeout(timer);
    }, [updateStatus]);
    const dismiss = useCallback(() => {
        // The native close handler hides the panel and publishes its visibility.
        void getCurrentWindow().close();
    }, []);
    const updateShortcut = async (combo: string) => {
        await invoke('set_shortcut', { combo });
        await setAppState('shortcut', combo);
        setShortcut(combo);
        setShortcutError(null);
    };
    const finish = async () => {
        await setAppState('onboarded', '1');
        localStorage.removeItem(SETUP_STEP_KEY);
        setSetup(false);
        setSection('home');
        focusTab();
    };
    useEffect(() => {
        if (!visible || setup !== false) return;
        const handle = (event: KeyboardEvent) => {
            if (
                event.defaultPrevented ||
                event.isComposing ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey
            )
                return;
            const el = event.target instanceof Element ? event.target : null;
            if (
                document.querySelector('[role="dialog"], dialog[open]') ||
                el?.closest('[role="listbox"],[role="menu"]')
            )
                return;
            // Let form controls and shortcut recording own their keystrokes.
            if (
                el?.closest(
                    'textarea,select,[contenteditable="true"],input:not([type="checkbox"]):not([type="range"]),.hotkey-capture-button--listening',
                )
            )
                return;
            let next: OverlaySection | undefined;
            if (event.key === 'Tab') {
                const index = pages.findIndex((p) => p.id === section);
                next = pages[(index + (event.shiftKey ? -1 : 1) + pages.length) % pages.length]?.id;
            } else if (/^[1-9]$/.test(event.key) && !event.shiftKey) {
                next = pages[Number(event.key) - 1]?.id;
            }
            if (next) {
                event.preventDefault();
                setSection(next);
                focusTab();
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                dismiss();
                return;
            }
            navigateOverlayItems(event, section === 'home');
        };
        window.addEventListener('keydown', handle);
        return () => window.removeEventListener('keydown', handle);
    }, [visible, setup, pages, section, dismiss]);
    if (setup === null) return null;
    return (
        <MusicProvider shortcutsEnabled={visible && !setup}>
            {setup ? (
                <main className="setup-window">
                    <div
                        className="center-drag-strip"
                        title="Drag to move Jump Station"
                        onMouseDown={(event) => {
                            if (event.button === 0) void invoke('start_dashboard_drag');
                        }}
                    />
                    <Onboarding
                        finish={() => void finish()}
                        {...{ shortcut, shortcutError, updateShortcut, defaultShortcut }}
                    />
                </main>
            ) : (
                (visible || section === 'settings') && (
                    <CenteredOverlay
                        section={section}
                        pages={pages}
                        select={setSection}
                        dismiss={dismiss}
                    >
                        {updateError && section !== 'settings' && (
                            <div className="update-toast" role="alert">
                                {updateError}
                            </div>
                        )}
                        {section === 'home' && <UpdateBanner {...updater} />}
                        {section === 'home' && (
                            <OverlayHome
                                select={setSection}
                                auth={<AuthenticatorPanel preview onCopied={dismiss} />}
                                prs={
                                    <PullRequestsPanel
                                        compact
                                        onOpenSettings={() => setSection('settings')}
                                        onOpenPr={dismiss}
                                    />
                                }
                                calendar={<CalendarPanel compact onOpened={dismiss} />}
                                music={<MusicPanel compact />}
                            />
                        )}
                        {section === 'prs' && (
                            <PullRequestsPanel
                                onOpenSettings={() => setSection('settings')}
                                onOpenPr={dismiss}
                            />
                        )}
                        {section === 'calendar' && <CalendarPanel onOpened={dismiss} />}
                        {section === 'authenticator' && <AuthenticatorPanel onCopied={dismiss} />}
                        {section === 'music' && <MusicPanel />}
                        {section === 'bluetooth' && <BluetoothPanel />}
                        {section === 'settings' && (
                            <Preferences
                                updater={updater}
                                automatic={automatic ?? true}
                                setAutomatic={(enabled) => {
                                    setAutomatic(enabled);
                                    void setAppState('auto-check-updates', enabled ? '1' : '0');
                                }}
                                {...{ shortcut, shortcutError, updateShortcut, defaultShortcut }}
                            />
                        )}
                    </CenteredOverlay>
                )
            )}
        </MusicProvider>
    );
}
