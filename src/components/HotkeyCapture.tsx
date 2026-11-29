import { useState } from 'react';
import { formatCombo } from '../lib/hotkeys';

interface Props {
    value: string;
    registrationError?: string | null;
    defaultCombo: string;
    label: string;
    onChange: (combo: string) => Promise<void>;
    onReset: () => Promise<void>;
}

const MODIFIER_CODES = new Set([
    'ShiftLeft',
    'ShiftRight',
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'MetaLeft',
    'MetaRight',
]);

function comboFromEvent(e: React.KeyboardEvent<HTMLButtonElement>): string | null {
    if (MODIFIER_CODES.has(e.code)) return null;
    const mods: string[] = [];
    if (e.metaKey) mods.push('Super');
    if (e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (mods.length === 0) return null;
    return [...mods, e.code].join('+');
}

export function HotkeyCapture({
    value,
    defaultCombo,
    label,
    onChange,
    onReset,
    registrationError,
}: Props) {
    const [listening, setListening] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const handleKeyDown = async (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (!listening) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            setListening(false);
            return;
        }
        const combo = comboFromEvent(e);
        if (!combo) {
            // Modifier-only or no modifier — stay in capture mode.
            e.preventDefault();
            return;
        }
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
            await onChange(combo);
            setListening(false);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };

    const handleReset = async () => {
        setBusy(true);
        setError(null);
        try {
            await onReset();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="hotkey-row">
            <span className="hotkey-label">{label}</span>
            <button
                type="button"
                className={
                    listening
                        ? 'hotkey-capture-button hotkey-capture-button--listening'
                        : 'hotkey-capture-button'
                }
                onClick={() => setListening(true)}
                onBlur={() => setListening(false)}
                onKeyDown={(e) => void handleKeyDown(e)}
                disabled={busy}
                aria-label={`Change ${label} shortcut`}
            >
                {listening ? 'Press a combo…' : formatCombo(value)}
            </button>
            {value !== defaultCombo ? (
                <button
                    type="button"
                    className="settings-link"
                    onClick={() => void handleReset()}
                    disabled={busy}
                >
                    Reset
                </button>
            ) : null}
            {registrationError && !listening && (
                <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                        setBusy(true);
                        try {
                            await onChange(value);
                            setError(null);
                        } catch (err) {
                            setError(String(err));
                        } finally {
                            setBusy(false);
                        }
                    }}
                >
                    Retry shortcut
                </button>
            )}
            {(error || registrationError) && (
                <span role="alert" className="settings-error">
                    {error || registrationError}
                </span>
            )}
        </div>
    );
}
