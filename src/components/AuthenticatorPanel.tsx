import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, open } from '@tauri-apps/plugin-dialog';
import { Camera, Check, Eye, EyeOff, Import } from 'lucide-react';
import {
    type CSSProperties,
    type MouseEvent,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';

import './AuthenticatorPanel.css';
import { type AccountCode, AuthenticatorCard } from './AuthenticatorCard';
import { HomeWidgetActions } from './HomeWidgetActions';

interface ImportReport {
    added: number;
    duplicates: number;
    parts: string[];
}

export function AuthenticatorPanel({
    preview = false,
    onCopied,
}: { preview?: boolean; onCopied?: () => void } = {}) {
    const [accounts, setAccounts] = useState<AccountCode[] | null>(null);
    const [codesVisible, setCodesVisible] = useState(false);
    const [now, setNow] = useState(Date.now);
    const readSequence = useRef(0);
    const [message, setMessage] = useState('');
    const [readError, setReadError] = useState('');
    const [busy, setBusy] = useState(false);
    const copySequence = useRef(0);
    const [copyFeedback, setCopyFeedback] = useState<{
        id: number;
        position: CSSProperties;
        message: 'Copied' | 'Copy failed' | 'Code expired';
    } | null>(null);
    const [dragId, setDragId] = useState<string | null>(null);
    const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
    const expired = accounts?.some((a) => a.expires !== null && a.expires * 1000 <= now) ?? false;

    useEffect(() => {
        const tick = () => setNow(Date.now());
        const timer = window.setInterval(tick, 500);
        window.addEventListener('focus', tick);
        return () => {
            clearInterval(timer);
            window.removeEventListener('focus', tick);
        };
    }, []);

    const reload = useCallback(async () => {
        const request = ++readSequence.current;
        try {
            const rows = await invoke<AccountCode[]>(
                'authenticator_codes',
                preview ? { limit: 5 } : undefined,
            );
            if (readSequence.current === request) {
                setAccounts(rows);
                setReadError('');
            }
        } catch (error) {
            if (readSequence.current === request) setReadError(String(error));
        }
    }, [preview]);

    useEffect(() => {
        void reload();
        return () => {
            ++readSequence.current;
        };
    }, [reload]);

    useEffect(() => {
        if (expired) void reload();
    }, [expired, reload]);

    async function action(work: () => Promise<void>) {
        setBusy(true);
        setMessage('');
        try {
            await work();
            return true;
        } catch (error) {
            setMessage(String(error));
            return false;
        } finally {
            setBusy(false);
        }
    }

    async function change(command: string, args: Record<string, unknown>) {
        await invoke(command, args);
        await reload();
    }

    function move(id: string, target: string, after: boolean) {
        if (id !== target) void action(() => change('authenticator_move', { id, target, after }));
    }

    async function copyCode(account: AccountCode, event: MouseEvent<HTMLButtonElement>) {
        const id = ++copySequence.current;
        const rect = event.currentTarget.getBoundingClientRect();
        // Keyboard activation has no pointer coordinates. Anchor it to the code.
        const x = event.detail === 0 ? rect.left + rect.width / 2 : event.clientX;
        const y = event.detail === 0 ? rect.top : event.clientY;
        const position = {
            ...(x < window.innerWidth / 2
                ? { left: x + 10 }
                : { right: window.innerWidth - x + 10 }),
            ...(y < 40 ? { top: y + 10 } : { bottom: window.innerHeight - y + 10 }),
        };
        if (account.expires !== null && Date.now() >= account.expires * 1000) {
            setCopyFeedback({ id, position, message: 'Code expired' });
            return;
        }
        try {
            await navigator.clipboard.writeText(account.code);
            if (id === copySequence.current) {
                setCopyFeedback({ id, position, message: 'Copied' });
                onCopied?.();
            }
        } catch {
            if (id === copySequence.current)
                setCopyFeedback({ id, position, message: 'Copy failed' });
        }
    }

    async function importImages() {
        const paths = await open({
            multiple: true,
            title: 'Import authenticator QR screenshots',
            filters: [{ name: 'QR screenshots', extensions: ['png', 'jpg', 'jpeg'] }],
        });
        if (!paths?.length) return;
        const report = await invoke<ImportReport>('authenticator_import', { paths });
        await showImportReport(report);
    }

    async function scanCamera() {
        const report = await invoke<ImportReport | null>('authenticator_scan_camera');
        if (report) await showImportReport(report);
    }

    async function showImportReport(report: ImportReport) {
        const parts = report.parts.length
            ? ` Google export pages: ${report.parts.join(', ')}.`
            : '';
        setMessage(`Added ${report.added}. Already saved: ${report.duplicates}.${parts}`);
        await reload();
    }

    async function remove(account: AccountCode) {
        if (
            !(await ask(`Remove ${account.label} from Jump Station?`, {
                title: 'Remove account',
                kind: 'warning',
            }))
        )
            return;
        await invoke('authenticator_remove', { id: account.id });
        await reload();
    }

    const cameraButton = (
        <button
            type="button"
            className={preview ? 'home-auth-import' : 'auth-import'}
            aria-label="Scan with camera"
            title="Scan with camera"
            disabled={busy}
            onClick={() => void action(scanCamera)}
        >
            <Camera size={preview ? 16 : 18} aria-hidden="true" />
            {preview && 'Scan with camera'}
        </button>
    );

    return (
        <section
            className={preview ? 'home-auth' : 'panel-content authenticator'}
            aria-label="Authenticator"
        >
            {!preview && (
                <header>
                    <div>
                        <h2>Authenticator</h2>
                        {accounts && !readError && (
                            <small>
                                {accounts.length} saved{' '}
                                {accounts.length === 1 ? 'account' : 'accounts'}
                            </small>
                        )}
                    </div>
                    <div className="auth-import-actions">
                        {cameraButton}
                        <button
                            type="button"
                            className="auth-import"
                            aria-label="Import QR images"
                            title="Import QR images"
                            disabled={busy}
                            onClick={() => void action(importImages)}
                        >
                            <Import size={18} aria-hidden="true" />
                        </button>
                    </div>
                </header>
            )}
            {message && <output>{message}</output>}
            {readError ? (
                <p role="alert">
                    {readError}{' '}
                    <button type="button" onClick={() => void reload()}>
                        Retry
                    </button>
                </p>
            ) : accounts === null ? (
                <p>Loading accounts…</p>
            ) : accounts.length === 0 ? (
                preview ? (
                    <div className="auth-import-actions home-import-actions">
                        <button
                            type="button"
                            className="home-auth-import"
                            disabled={busy}
                            onClick={() => void action(importImages)}
                        >
                            <Import size={16} aria-hidden="true" />
                            Import QR images
                        </button>
                        {cameraButton}
                    </div>
                ) : (
                    <p className="panel-empty">No accounts yet.</p>
                )
            ) : preview ? (
                <>
                    <HomeWidgetActions>
                        <button
                            type="button"
                            aria-label={codesVisible ? 'Hide codes' : 'Show codes'}
                            title={codesVisible ? 'Hide codes' : 'Show codes'}
                            onClick={() => setCodesVisible((visible) => !visible)}
                        >
                            {codesVisible ? (
                                <EyeOff size={16} aria-hidden="true" />
                            ) : (
                                <Eye size={16} aria-hidden="true" />
                            )}
                        </button>
                    </HomeWidgetActions>
                    <ul className="home-codes">
                        {accounts.slice(0, 5).map((account) => {
                            const remaining =
                                account.expires === null
                                    ? null
                                    : Math.max(0, account.expires - now / 1000);
                            const middle = Math.floor(account.code.length / 2);
                            const digits = codesVisible
                                ? `${account.code.slice(0, middle)} ${account.code.slice(middle)}`
                                : '••• •••';
                            return (
                                <li key={account.id}>
                                    <button
                                        type="button"
                                        aria-label={`Copy code for ${account.label}`}
                                        title={account.label}
                                        disabled={remaining === 0}
                                        onClick={(event) => void copyCode(account, event)}
                                    >
                                        <span>{account.label}</span>
                                        <strong>{remaining === 0 ? '…' : digits}</strong>
                                        {remaining !== null && (
                                            <progress
                                                aria-label="Code lifetime elapsed"
                                                max={account.period}
                                                value={account.period - remaining}
                                            />
                                        )}
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            ) : (
                // biome-ignore lint/a11y/noNoninteractiveTabindex: This independently scrolling list also accepts keyboard scroll commands.
                <ul className="auth-account-list" aria-label="Saved accounts" tabIndex={0}>
                    {accounts.map((a, index) => (
                        <li
                            key={a.id}
                            className="auth-card"
                            data-dragging={dragId === a.id || undefined}
                            data-drop={
                                drop?.id === a.id ? (drop.after ? 'after' : 'before') : undefined
                            }
                            onDragEnd={() => {
                                setDragId(null);
                                setDrop(null);
                            }}
                            onDragOver={(e) => {
                                if (!dragId || dragId === a.id) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                const rect = e.currentTarget.getBoundingClientRect();
                                setDrop({
                                    id: a.id,
                                    after: e.clientY >= rect.top + rect.height / 2,
                                });
                            }}
                            onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                                    setDrop(null);
                            }}
                            onDrop={(e) => {
                                if (!dragId) return;
                                e.preventDefault();
                                const rect = e.currentTarget.getBoundingClientRect();
                                move(dragId, a.id, e.clientY >= rect.top + rect.height / 2);
                                setDragId(null);
                                setDrop(null);
                            }}
                        >
                            <AuthenticatorCard
                                account={a}
                                now={now}
                                busy={busy}
                                onDrag={(e) => {
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', a.id);
                                    const card = e.currentTarget.closest('li');
                                    if (card)
                                        e.dataTransfer.setDragImage(
                                            card,
                                            12,
                                            card.offsetHeight / 2,
                                        );
                                    setDragId(a.id);
                                }}
                                onStep={(dir) => {
                                    const target = accounts[index + dir];
                                    if (target) move(a.id, target.id, dir > 0);
                                }}
                                onCopy={(e) => void copyCode(a, e)}
                                onBeginRename={() =>
                                    action(async () => {
                                        await getCurrentWindow().setFocus();
                                        await getCurrentWebview().setFocus();
                                    })
                                }
                                onRename={(label) =>
                                    action(() =>
                                        change('authenticator_rename', { id: a.id, label }),
                                    )
                                }
                                onRemove={() => void action(() => remove(a))}
                                onAdvance={() =>
                                    void action(() =>
                                        change('authenticator_advance', {
                                            id: a.id,
                                            expected: a.counter,
                                        }),
                                    )
                                }
                            />
                        </li>
                    ))}
                </ul>
            )}
            {copyFeedback && (
                <output
                    key={copyFeedback.id}
                    className="auth-copy-feedback"
                    style={copyFeedback.position}
                    onAnimationEnd={() => setCopyFeedback(null)}
                >
                    {copyFeedback.message === 'Copied' && <Check size={13} aria-hidden="true" />}
                    {copyFeedback.message}
                </output>
            )}
        </section>
    );
}
