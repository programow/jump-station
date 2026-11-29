export const SCENES = {
    rain: {
        label: 'Rain',
        controls: { rain: 'Rain amount', wind: 'Wind', thunder: 'Thunder frequency' },
    },
    forest: {
        label: 'Forest',
        controls: { wind: 'Wind', crickets: 'Crickets', rain: 'Rain amount' },
    },
    beach: {
        label: 'Beach',
        controls: {
            frequency: 'Wave frequency',
            size: 'Wave size',
            wind: 'Wind',
            horns: 'Distant horns',
        },
    },
} as const;
export type Scene = keyof typeof SCENES;

export interface SoundscapeSettings {
    scene: Scene;
    volume: number;
    mixes: Record<Scene, Record<string, number>>;
}

export const DEFAULT_SOUNDSCAPE: SoundscapeSettings = {
    scene: 'rain',
    volume: 0.45,
    mixes: {
        rain: { rain: 0.65, wind: 0.22, thunder: 0.16 },
        forest: { wind: 0.45, crickets: 0.38, rain: 0 },
        beach: { frequency: 0.45, size: 0.65, wind: 0.22, horns: 0 },
    },
};

export type SoundscapeCommand =
    | { kind: 'play' }
    | { kind: 'pause' }
    | { kind: 'scene'; scene: Scene }
    | { kind: 'volume'; value: number }
    | { kind: 'mix'; scene: Scene; key: string; value: number };

function level(value: unknown, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.min(1, value))
        : fallback;
}

export function parseSoundscapeSettings(raw: string | null): SoundscapeSettings {
    if (!raw) return DEFAULT_SOUNDSCAPE;
    try {
        const saved = JSON.parse(raw);
        const mixes = { ...DEFAULT_SOUNDSCAPE.mixes };
        for (const scene of Object.keys(mixes) as Scene[]) {
            mixes[scene] = Object.fromEntries(
                Object.entries(mixes[scene]).map(([key, fallback]) => [
                    key,
                    level(saved?.mixes?.[scene]?.[key], fallback),
                ]),
            );
        }
        return {
            scene:
                typeof saved?.scene === 'string' && Object.hasOwn(SCENES, saved.scene)
                    ? saved.scene
                    : DEFAULT_SOUNDSCAPE.scene,
            volume: level(saved?.volume, DEFAULT_SOUNDSCAPE.volume),
            mixes,
        };
    } catch {
        return DEFAULT_SOUNDSCAPE;
    }
}

export function changeSoundscape(
    settings: SoundscapeSettings,
    cmd: Exclude<SoundscapeCommand, { kind: 'play' | 'pause' }>,
): SoundscapeSettings {
    if (cmd.kind === 'volume') return { ...settings, volume: level(cmd.value, settings.volume) };
    if (!Object.hasOwn(SCENES, cmd.scene)) return settings;
    if (cmd.kind === 'scene') return { ...settings, scene: cmd.scene };
    const mix = settings.mixes[cmd.scene];
    const previous = mix[cmd.key];
    if (!Object.hasOwn(mix, cmd.key) || previous === undefined) return settings;
    return {
        ...settings,
        mixes: {
            ...settings.mixes,
            [cmd.scene]: { ...mix, [cmd.key]: level(cmd.value, previous) },
        },
    };
}
