import { Ellipsis, GripVertical } from 'lucide-react';
import { type DragEvent, type MouseEventHandler, useEffect, useRef, useState } from 'react';

export interface AccountCode {
    id: string;
    issuer: string;
    name: string;
    label: string;
    code: string;
    expires: number | null;
    period: number;
    counter: string | null;
}

interface Props {
    account: AccountCode;
    now: number;
    busy: boolean;
    onDrag: (event: DragEvent<HTMLButtonElement>) => void;
    onStep: (direction: number) => void;
    onCopy: MouseEventHandler<HTMLButtonElement>;
    onRemove: () => void;
    onBeginRename: () => Promise<boolean>;
    onRename: (label: string) => Promise<boolean>;
    onAdvance: () => void;
}

export function AuthenticatorCard({
    account,
    now,
    busy,
    onDrag,
    onStep,
    onCopy,
    onRemove,
    onBeginRename,
    onRename,
    onAdvance,
}: Props) {
    const [menu, setMenu] = useState(false);
    const [draft, setDraft] = useState<string | null>(null);
    const actions = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const editing = draft !== null;
    useEffect(() => {
        if (editing) {
            input.current?.focus();
            input.current?.select();
        }
    }, [editing]);
    useEffect(() => {
        if (!menu) return;
        const outside = (event: PointerEvent) => {
            if (!actions.current?.contains(event.target as Node)) setMenu(false);
        };
        const onEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setMenu(false);
                trigger.current?.focus();
            }
        };
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', onEscape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', onEscape);
        };
    }, [menu]);
    const { code, expires, label } = account;
    const expired = expires !== null && now >= expires * 1000;
    const fraction =
        expires === null
            ? null
            : Math.min(1, Math.max(0, 1 - (expires - now / 1000) / account.period));
    const subtitle = account.name !== label ? account.name : '';
    return (
        <>
            <button
                type="button"
                className="auth-grip"
                draggable={!busy && !editing}
                disabled={busy || editing}
                onDragStart={onDrag}
                aria-label={`Reorder ${label}`}
                title="Drag to reorder, or use the up and down arrow keys"
                onKeyDown={(e) => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    onStep(e.key === 'ArrowUp' ? -1 : 1);
                }}
            >
                <GripVertical size={16} />
            </button>
            <div className="auth-card-body">
                {draft === null ? (
                    <strong>{label}</strong>
                ) : (
                    <form
                        className="auth-rename"
                        onSubmit={async (e) => {
                            e.preventDefault();
                            if (!draft.trim() || busy) return;
                            if (await onRename(draft.trim())) {
                                setDraft(null);
                                trigger.current?.focus();
                            }
                        }}
                    >
                        <input
                            ref={input}
                            aria-label="Account label"
                            value={draft}
                            disabled={busy}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                    setDraft(null);
                                    trigger.current?.focus();
                                }
                            }}
                        />
                        <button type="submit" disabled={!draft.trim() || busy}>
                            Save
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                setDraft(null);
                                trigger.current?.focus();
                            }}
                        >
                            Cancel
                        </button>
                    </form>
                )}
                {subtitle && <small>{subtitle}</small>}
                <button
                    type="button"
                    className="auth-code"
                    aria-label={`Copy code for ${label}`}
                    title="Click to copy code"
                    onClick={onCopy}
                    disabled={busy || expired}
                >
                    {expired
                        ? '…'
                        : `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}`}
                </button>
                {expires === null && (
                    <button type="button" disabled={busy} onClick={onAdvance}>
                        Next code
                    </button>
                )}
            </div>
            <div
                className="auth-more"
                ref={actions}
                onBlur={(e) => {
                    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
                        setMenu(false);
                }}
            >
                <button
                    type="button"
                    ref={trigger}
                    className="auth-menu-trigger"
                    aria-label={`Actions for ${label}`}
                    aria-expanded={menu}
                    disabled={busy}
                    onClick={() => setMenu(!menu)}
                >
                    <Ellipsis size={17} />
                </button>
                {menu && (
                    <div className="auth-menu">
                        <button
                            type="button"
                            onClick={async () => {
                                setMenu(false);
                                if (await onBeginRename()) setDraft(label);
                            }}
                        >
                            Rename
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setMenu(false);
                                onRemove();
                            }}
                        >
                            Remove
                        </button>
                    </div>
                )}
            </div>
            {fraction !== null && (
                <progress
                    className="auth-progress"
                    aria-label={`Code lifetime elapsed for ${label}`}
                    aria-valuetext={`${Math.max(0, Math.ceil((expires ?? 0) - now / 1000))} seconds remaining`}
                    max={1}
                    value={fraction}
                />
            )}
        </>
    );
}
