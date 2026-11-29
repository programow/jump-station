import { useCallback, useEffect, useRef, useState } from 'react';
import { getAppState, setAppState } from '../lib/settings';
import type { SoundscapeAudio } from '../lib/soundscapeAudio';
import {
    DEFAULT_SOUNDSCAPE,
    type SoundscapeCommand,
    type SoundscapeSettings,
    changeSoundscape,
    parseSoundscapeSettings,
} from '../lib/soundscapes';

const SETTINGS_KEY = 'soundscape_settings';

interface Playback {
    settings: SoundscapeSettings;
    playing: boolean;
    pending: boolean;
    error: string | null;
}
const initial: Playback = {
    settings: DEFAULT_SOUNDSCAPE,
    playing: false,
    pending: false,
    error: null,
};

export function useSoundscape() {
    const [state, setState] = useState(initial);
    const [ready, setReady] = useState(false);
    const command = useRef<(cmd: SoundscapeCommand) => void>();
    const dispatch = useCallback((cmd: SoundscapeCommand) => command.current?.(cmd), []);

    useEffect(() => {
        let mounted = true;
        let current = initial;
        let audio: SoundscapeAudio | undefined;
        let generation = 0;
        let dirty: SoundscapeSettings | undefined;
        let writing = false;
        let initialized = false;
        function publish(patch: Partial<Playback> = {}) {
            if (!mounted) return;
            current = { ...current, ...patch };
            setState(current);
        }
        // Keep at most one write in flight and one latest mix while a slider is moving.
        async function save(settings: SoundscapeSettings) {
            dirty = settings;
            if (writing) return;
            writing = true;
            while (dirty) {
                const next = dirty;
                dirty = undefined;
                try {
                    await setAppState(SETTINGS_KEY, JSON.stringify(next));
                } catch {
                    publish({ error: 'Could not save the soundscape mix.' });
                }
            }
            writing = false;
        }
        function playbackFailed(error: unknown, settings = current.settings) {
            audio?.dispose();
            audio = undefined;
            publish({
                settings,
                playing: false,
                pending: false,
                error: `Could not play soundscape: ${String(error)}`,
            });
        }
        async function play() {
            if (current.playing || current.pending) return;
            const attempt = ++generation;
            publish({ pending: true, error: null });
            try {
                if (!audio) {
                    const module = await import('../lib/soundscapeAudio');
                    if (!mounted || generation !== attempt) return;
                    audio = new module.SoundscapeAudio();
                }
                const settings = current.settings;
                await audio.start(settings);
                if (!mounted || generation !== attempt) return;
                if (current.settings !== settings) audio.update(current.settings);
                publish({ playing: true, pending: false });
            } catch (error) {
                if (!mounted || generation !== attempt) return;
                playbackFailed(error);
            }
        }
        function handle(cmd: SoundscapeCommand) {
            if (!mounted || !initialized) return;
            switch (cmd.kind) {
                case 'play':
                    void play();
                    return;
                case 'pause':
                    generation++;
                    audio?.stop();
                    publish({ playing: false, pending: false, error: null });
                    return;
                default: {
                    const settings = changeSoundscape(current.settings, cmd);
                    try {
                        if (current.playing) audio?.update(settings);
                        publish({ settings, error: null });
                    } catch (error) {
                        playbackFailed(error, settings);
                    }
                    void save(settings);
                }
            }
        }

        async function initialize() {
            let settings = DEFAULT_SOUNDSCAPE;
            let error: string | null = null;
            try {
                settings = parseSoundscapeSettings(await getAppState(SETTINGS_KEY));
            } catch {
                error = 'Could not load the saved soundscape mix.';
            }
            if (!mounted) return;
            initialized = true;
            command.current = handle;
            setReady(true);
            publish({ settings, error });
        }
        void initialize();
        return () => {
            mounted = false;
            command.current = undefined;
            audio?.dispose();
        };
    }, []);

    return { state, dispatch, ready };
}
