import {
    ArrowLeft,
    ArrowRight,
    CalendarDays,
    Check,
    Command,
    GitPullRequest,
    Orbit,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCombo } from '../lib/hotkeys';
import {
    DEFAULT_LIST_REFRESH_MINUTES,
    getListRefreshMinutes,
    setListRefreshMinutes,
} from '../lib/settings';
import { GoogleAccountsSettings } from './CalendarPanel';
import { GitHubSettings } from './GitHubSettings';
import { HotkeyCapture } from './HotkeyCapture';

export function Onboarding({ finish, shortcut }: { finish: () => void; shortcut: string }) {
    const [step, setStep] = useState<'github' | 'google'>(() =>
        localStorage.getItem('jump-station:setup-step') === 'google' ? 'google' : 'github',
    );
    function select(next: 'github' | 'google') {
        localStorage.setItem('jump-station:setup-step', next);
        setStep(next);
    }
    return (
        <div className="welcome">
            <aside className="welcome-guide">
                <div className="brand">
                    <Orbit size={25} /> Jump Station
                </div>
                <h1>Set up your workspace</h1>
                <nav aria-label="Setup steps">
                    <button
                        aria-current={step === 'github' ? 'step' : undefined}
                        onClick={() => select('github')}
                        type="button"
                    >
                        <GitPullRequest size={18} /> GitHub
                    </button>
                    <button
                        aria-current={step === 'google' ? 'step' : undefined}
                        onClick={() => select('google')}
                        type="button"
                    >
                        <CalendarDays size={18} /> Google Calendar
                    </button>
                </nav>
                <div className="summon-hint">
                    <Command size={15} />
                    <span>
                        Open Jump Station anywhere <kbd>{formatCombo(shortcut)}</kbd>
                    </span>
                </div>
            </aside>
            <section
                className="welcome-step"
                aria-label={step === 'github' ? 'Set up GitHub' : 'Set up Google Calendar'}
            >
                <div className="welcome-content" key={step}>
                    {step === 'github' ? <GitHubSettings /> : <GoogleAccountsSettings />}
                </div>
                <footer className="welcome-actions">
                    {step === 'google' && (
                        <button type="button" onClick={() => select('github')}>
                            <ArrowLeft size={15} /> Back
                        </button>
                    )}
                    <button
                        type="button"
                        className="primary"
                        onClick={() => (step === 'github' ? select('google') : finish())}
                    >
                        {step === 'github' ? 'Continue' : 'Open Jump Station'}
                        {step === 'github' ? <ArrowRight size={16} /> : <Check size={16} />}
                    </button>
                </footer>
            </section>
        </div>
    );
}

export function Preferences({
    shortcut,
    shortcutError,
    updateShortcut,
    defaultShortcut,
}: {
    shortcut: string;
    shortcutError: string | null;
    updateShortcut: (combo: string) => Promise<void>;
    defaultShortcut: string;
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
                <HotkeyCapture
                    value={shortcut}
                    defaultCombo={defaultShortcut}
                    label="Open Jump Station"
                    onChange={updateShortcut}
                    onReset={() => updateShortcut(defaultShortcut)}
                />
                {shortcutError && (
                    <p role="alert" className="panel-error">
                        {shortcutError}
                    </p>
                )}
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
        </div>
    );
}
