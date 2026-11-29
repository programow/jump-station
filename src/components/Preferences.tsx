import { ArrowLeft, ArrowRight, CalendarDays, Check, Command, GitPullRequest } from 'lucide-react';
import { useEffect, useState } from 'react';
import appIcon from '../../src-tauri/icons/jump-station.svg';
import type { UseUpdaterReturn } from '../hooks/useUpdater';
import { formatCombo } from '../lib/hotkeys';
import {
    DEFAULT_LIST_REFRESH_MINUTES,
    getListRefreshMinutes,
    setListRefreshMinutes,
} from '../lib/settings';
import { GoogleAccountsSettings } from './CalendarPanel';
import { GitHubSettings } from './GitHubSettings';
import { HotkeyCapture } from './HotkeyCapture';
import { UpdateSettings } from './Updates';

type ShortcutProps = {
    shortcut: string;
    shortcutError: string | null;
    updateShortcut: (combo: string) => Promise<void>;
    defaultShortcut: string;
};

function ShortcutPicker({
    shortcut,
    shortcutError,
    updateShortcut,
    defaultShortcut,
}: ShortcutProps) {
    return (
        <HotkeyCapture
            value={shortcut}
            defaultCombo={defaultShortcut}
            label="Open Jump Station"
            registrationError={shortcutError}
            onChange={updateShortcut}
            onReset={() => updateShortcut(defaultShortcut)}
        />
    );
}
const steps = [
    { id: 'shortcut', label: 'Keyboard shortcut', icon: Command },
    { id: 'github', label: 'GitHub', icon: GitPullRequest },
    { id: 'google', label: 'Google Calendar', icon: CalendarDays },
] as const;
export const SETUP_STEP_KEY = 'jump-station:onboarding-step';
export function Onboarding({ finish, ...shortcutProps }: ShortcutProps & { finish: () => void }) {
    const [index, setIndex] = useState(() =>
        Math.max(
            0,
            steps.findIndex((step) => step.id === localStorage.getItem(SETUP_STEP_KEY)),
        ),
    );
    const step = steps[index] ?? steps[0];
    const last = index === steps.length - 1;
    function select(index: number) {
        const next = steps[index];
        if (next) {
            localStorage.setItem(SETUP_STEP_KEY, next.id);
            setIndex(index);
        }
    }
    return (
        <div className="welcome">
            <aside className="welcome-guide">
                <div className="brand">
                    <img src={appIcon} width={30} height={30} alt="" /> Jump Station
                </div>
                <h1>Set up your workspace</h1>
                <nav aria-label="Setup steps">
                    {steps.map(({ id, label, icon: Icon }, i) => (
                        <button
                            type="button"
                            key={id}
                            aria-current={step.id === id ? 'step' : undefined}
                            onClick={() => select(i)}
                        >
                            <Icon size={18} /> {label}
                        </button>
                    ))}
                </nav>
                <div className="summon-hint">
                    <Command size={15} />
                    <span>
                        {shortcutProps.shortcutError ? (
                            'Open Jump Station from the menu bar'
                        ) : (
                            <>
                                Open Jump Station anywhere{' '}
                                <kbd>{formatCombo(shortcutProps.shortcut)}</kbd>
                            </>
                        )}
                    </span>
                </div>
            </aside>
            <section className="welcome-step" aria-label={step.label}>
                <div className="welcome-content" key={step.id}>
                    {step.id === 'shortcut' && (
                        <div className="shortcut-setup">
                            <h2>Keyboard shortcut</h2>
                            <p>
                                Use this shortcut to show or hide Jump Station from any app. Select
                                the keys to record a different combination.
                            </p>
                            <ShortcutPicker {...shortcutProps} />
                        </div>
                    )}
                    {step.id === 'github' && <GitHubSettings />}
                    {step.id === 'google' && <GoogleAccountsSettings />}
                </div>
                <footer className="welcome-actions">
                    {index > 0 && (
                        <button type="button" onClick={() => select(index - 1)}>
                            <ArrowLeft size={15} /> Back
                        </button>
                    )}
                    <button
                        type="button"
                        className="primary"
                        onClick={() => (last ? finish() : select(index + 1))}
                    >
                        {last ? 'Open Jump Station' : 'Continue'}{' '}
                        {last ? <Check size={16} /> : <ArrowRight size={16} />}
                    </button>
                </footer>
            </section>
        </div>
    );
}

export function Preferences({
    updater,
    automatic,
    setAutomatic,
    ...shortcutProps
}: ShortcutProps & {
    updater: UseUpdaterReturn;
    automatic: boolean;
    setAutomatic: (enabled: boolean) => void;
}) {
    const [interval, setIntervalValue] = useState(String(DEFAULT_LIST_REFRESH_MINUTES));
    const [notice, setNotice] = useState('');
    useEffect(() => {
        void getListRefreshMinutes().then((value) => setIntervalValue(String(value)));
    }, []);
    return (
        <div className="preferences">
            <section>
                <h2>Overlay</h2>
                <ShortcutPicker {...shortcutProps} />
                <form
                    className="refresh-preference"
                    onSubmit={async (event) => {
                        event.preventDefault();
                        try {
                            await setListRefreshMinutes(Number(interval));
                            setNotice('Saved');
                        } catch (error) {
                            setNotice(String(error));
                        }
                    }}
                >
                    <label htmlFor="refresh-minutes">Refresh pull requests and meetings</label>
                    <div>
                        <input
                            type="number"
                            required
                            id="refresh-minutes"
                            min={1}
                            max={1440}
                            value={interval}
                            onChange={(event) => {
                                setIntervalValue(event.target.value);
                                setNotice('');
                            }}
                        />
                        <span>minutes</span>
                        <button type="submit">Save</button>
                        <output>{notice}</output>
                    </div>
                </form>
            </section>
            <section>
                <GitHubSettings />
            </section>
            <section>
                <GoogleAccountsSettings />
            </section>
            <UpdateSettings {...{ updater, automatic, setAutomatic }} />
        </div>
    );
}
