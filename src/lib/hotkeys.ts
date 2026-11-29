export function formatCombo(combo: string): string {
    const parts = combo.split('+');
    if (parts.length === 0) return combo;
    const key = parts[parts.length - 1] ?? '';
    const modifiers = parts.slice(0, -1);
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
    const keyLabel = prettyKey(key);
    if (isMac) {
        const modLabel = modifiers.map((m) => MAC_SYMBOLS[normalizeModifier(m)] ?? m).join('');
        return `${modLabel}${keyLabel}`;
    }
    const modLabel = modifiers.map((m) => prettyMod(normalizeModifier(m))).join('+');
    return modLabel ? `${modLabel}+${keyLabel}` : keyLabel;
}

const MAC_SYMBOLS: Record<string, string> = {
    super: '⌘',
    cmd: '⌘',
    command: '⌘',
    control: '⌃',
    ctrl: '⌃',
    shift: '⇧',
    alt: '⌥',
    option: '⌥',
};

function normalizeModifier(mod: string): string {
    return mod.trim().toLowerCase();
}

function prettyMod(mod: string): string {
    switch (mod) {
        case 'super':
        case 'cmd':
        case 'command':
            return 'Cmd';
        case 'control':
        case 'ctrl':
            return 'Ctrl';
        case 'shift':
            return 'Shift';
        case 'alt':
        case 'option':
            return 'Alt';
        default:
            return mod;
    }
}

function prettyKey(code: string): string {
    if (code.startsWith('Key')) return code.slice(3).toUpperCase();
    if (code.startsWith('Digit')) return code.slice(5);
    if (code === 'Space') return 'Space';
    if (code === 'Enter') return '↩';
    if (code === 'Escape') return 'Esc';
    if (code === 'ArrowLeft') return '←';
    if (code === 'ArrowRight') return '→';
    if (code === 'ArrowUp') return '↑';
    if (code === 'ArrowDown') return '↓';
    return code;
}
