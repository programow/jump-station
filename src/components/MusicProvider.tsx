import { convertFileSrc } from '@tauri-apps/api/core';
import {
    type ReactNode,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { useSoundscape } from '../hooks/useSoundscape';
import {
    DEFAULT_MUSIC_VOLUME,
    type MusicFile,
    folderBasename,
    getMusicVolume,
    queueFromIndex,
    setMusicVolume,
    trackTitle,
} from '../lib/music';

import { getAppState, setAppState } from '../lib/settings';

export type AudioSource = 'noises' | 'music';

interface CurrentTrack {
    file: MusicFile;
    folder: string;
    queue: MusicFile[];
    index: number;
}

function usePlayback(shortcutsEnabled: boolean) {
    const soundscape = useSoundscape();
    const audio = useRef<HTMLAudioElement>(null);
    const [current, setCurrent] = useState<CurrentTrack | null>(null);
    const [isPlaying, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(DEFAULT_MUSIC_VOLUME);
    const [error, setError] = useState<string | null>(null);
    const [lastSource, setLastSource] = useState<AudioSource>('noises');
    const heard = useRef<AudioSource | null>(null);
    useEffect(() => {
        let live = true;
        void getAppState('last-audio-source')
            .then((saved) => {
                if (live && !heard.current && saved === 'music') setLastSource('music');
            })
            .catch(() => {});
        return () => {
            live = false;
        };
    }, []);
    const remember = useCallback((source: AudioSource) => {
        if (heard.current === source) return;
        heard.current = source;
        setLastSource(source);
        void setAppState('last-audio-source', source).catch(() => {});
    }, []);
    useEffect(() => {
        if (soundscape.state.playing) remember('noises');
    }, [soundscape.state.playing, remember]);

    const volumeChanged = useRef(false);

    useEffect(() => {
        let mounted = true;
        void getMusicVolume()
            .then((saved) => {
                if (mounted && !volumeChanged.current) setVolume(saved);
            })
            .catch(() => {
                if (mounted) setError('Could not load music volume.');
            });
        return () => {
            mounted = false;
        };
    }, []);

    useEffect(() => {
        if (audio.current) audio.current.volume = volume;
    }, [volume]);

    const play = useCallback(() => {
        const element = audio.current;
        if (!element) return;
        void element.play()?.catch((err: Error) => {
            if (err.name !== 'AbortError') setError(err.message);
        });
    }, []);

    const togglePlayback = useCallback(() => {
        if (audio.current?.paused) play();
        else audio.current?.pause();
    }, [play]);

    const {
        ready,
        state: { playing, pending },
        dispatch,
    } = soundscape;
    useEffect(() => {
        if (!shortcutsEnabled) return;
        function onSpace(event: KeyboardEvent) {
            if (
                event.key !== ' ' ||
                event.defaultPrevented ||
                event.isComposing ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey
            )
                return;
            const target = event.target instanceof Element ? event.target : document.activeElement;
            if (
                document.querySelector(
                    'dialog[open], [role="dialog"], [role="menu"], [role="listbox"]',
                ) ||
                target?.closest(
                    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="checkbox"], .hotkey-capture-button--listening',
                )
            )
                return;
            const homePlay = document.querySelector<HTMLButtonElement>('[data-home-play]');
            if (homePlay) {
                event.preventDefault();
                if (!event.repeat) homePlay.click();
                return;
            }
            const useTrack = current && !target?.closest('.soundscape-play');
            if (!useTrack && !ready) return;
            event.preventDefault();
            if (event.repeat) return;
            if (useTrack) togglePlayback();
            else dispatch({ kind: playing || pending ? 'pause' : 'play' });
        }
        window.addEventListener('keydown', onSpace);
        return () => window.removeEventListener('keydown', onSpace);
    }, [shortcutsEnabled, current, ready, playing, pending, dispatch, togglePlayback]);

    useEffect(() => {
        const element = audio.current;
        setCurrentTime(0);
        setDuration(0);
        if (!element) return;
        if (current) {
            element.src = convertFileSrc(current.file.path);
            element.load();
            play();
        } else if (element.hasAttribute('src')) {
            element.pause();
            element.removeAttribute('src');
            element.load();
        }
    }, [current, play]);

    const skip = useCallback((step: number, stopAtEnd = false) => {
        setCurrent((previous) => {
            if (!previous) return null;
            const index = previous.index + step;
            const file = previous.queue[index];
            if (!file) return stopAtEnd ? null : previous;
            return { ...previous, file, index };
        });
    }, []);

    useEffect(() => {
        if (!('mediaSession' in navigator)) return;
        const session = navigator.mediaSession;
        if (!current) return;
        session.metadata = new MediaMetadata({
            title: trackTitle(current.file),
            artist: folderBasename(current.folder),
        });
        const handlers = {
            play,
            pause: () => audio.current?.pause(),
            previoustrack: () => skip(-1),
            nexttrack: () => skip(1),
        };
        const actions = Object.keys(handlers) as (keyof typeof handlers)[];
        for (const action of actions) session.setActionHandler(action, handlers[action]);
        return () => {
            session.metadata = null;
            for (const action of actions) session.setActionHandler(action, null);
        };
    }, [current, play, skip]);

    return {
        lastSource,
        remember,
        audio,
        current,
        currentTime,
        duration,
        volume,
        error,
        isPlaying,
        soundscape,
        skip,
        setCurrentTime,
        setDuration,
        setPlaying,
        setVolume(value: number) {
            if (!Number.isFinite(value)) return;
            const level = Math.max(0, Math.min(1, value));
            volumeChanged.current = true;
            setVolume(level);
            void setMusicVolume(level).catch(() => setError('Could not save music volume.'));
        },
        seek(time: number) {
            if (audio.current && Number.isFinite(time)) audio.current.currentTime = time;
        },
        startQueue(folder: string, files: MusicFile[], startIndex: number) {
            const queue = queueFromIndex(files, startIndex);
            const file = queue[0];
            if (!file) return;
            setError(null);
            setCurrent({ file, folder, queue, index: 0 });
        },
        stop() {
            audio.current?.pause();
            setPlaying(false);
            setError(null);
            setCurrent(null);
        },
        togglePlayback,
    };
}

const Playback = createContext<ReturnType<typeof usePlayback> | null>(null);

export function useMusic() {
    const playback = useContext(Playback);
    if (!playback) throw new Error('The music player requires MusicProvider.');
    return playback;
}

/** The window stays mounted when hidden. Navigation only replaces the controls. */
export function MusicProvider({
    children,
    shortcutsEnabled = false,
}: { children: ReactNode; shortcutsEnabled?: boolean }) {
    const player = usePlayback(shortcutsEnabled);
    return (
        <Playback.Provider value={player}>
            {children}
            {/* biome-ignore lint/a11y/useMediaCaption: local music playback */}
            <audio
                ref={player.audio}
                onPlay={() => player.setPlaying(true)}
                onPlaying={() => player.remember('music')}
                onPause={() => player.setPlaying(false)}
                onTimeUpdate={(event) => player.setCurrentTime(event.currentTarget.currentTime)}
                onLoadedMetadata={(event) => player.setDuration(event.currentTarget.duration)}
                onEnded={() => player.skip(1, true)}
                preload="metadata"
            />
        </Playback.Provider>
    );
}
