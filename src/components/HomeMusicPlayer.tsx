import { open } from '@tauri-apps/plugin-dialog';
import { Disc3, FolderPlus, Pause, Play, SkipForward, Volume2 } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import {
    type MusicFile,
    addMusicFolder,
    folderBasename,
    getMusicFolders,
    listMusicFiles,
    trackTitle,
} from '../lib/music';
import { HomeWidgetActions } from './HomeWidgetActions';
import { type AudioSource, useMusic } from './MusicProvider';
import { SoundscapeControls } from './SoundscapeControls';

export function HomeMusicPlayer() {
    const player = useMusic();
    const [selected, select] = useState<AudioSource | null>(null);
    const source = selected ?? player.lastSource;
    return (
        <div className="home-audio">
            <HomeWidgetActions>
                <fieldset className="home-source" aria-label="Audio source">
                    {(['noises', 'music'] as const).map((s) => (
                        <button
                            type="button"
                            key={s}
                            aria-pressed={source === s}
                            onClick={() => select(s)}
                        >
                            {s === 'noises' ? 'Noises' : 'Music'}
                        </button>
                    ))}
                </fieldset>
            </HomeWidgetActions>
            {source === 'noises' ? (
                <SoundscapeControls
                    compact
                    playback={player.soundscape}
                    onStart={() => player.audio.current?.pause()}
                />
            ) : (
                <LocalPlayer />
            )}
        </div>
    );
}

function LocalPlayer() {
    const player = useMusic();
    const { current, volume, soundscape } = player;
    const [library, setLibrary] = useState<{ folder: string; files: MusicFile[] }[]>([]);
    const [updatedFolders, setUpdatedFolders] = useState<string[] | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        let live = true;
        async function load() {
            const folders = updatedFolders ?? (await getMusicFolders());
            const results = await Promise.allSettled(
                folders.map(async (folder) => ({ folder, files: await listMusicFiles(folder) })),
            );
            if (!live) return;
            setLibrary(results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])));
            if (results.some((r) => r.status === 'rejected'))
                setError('Could not read a music folder.');
        }
        void load()
            .catch((e) => {
                if (live) setError(String(e));
            })
            .finally(() => {
                if (live) setLoaded(true);
            });
        return () => {
            live = false;
        };
    }, [updatedFolders]);
    async function addFolder() {
        try {
            const folder = await open({ directory: true, multiple: false });
            if (typeof folder === 'string') {
                setUpdatedFolders(await addMusicFolder(folder));
                setError('');
            }
        } catch (e) {
            setError(String(e));
        }
    }
    const groups = library.filter((group) => group.files.length);
    const first = groups[0];
    function pauseNoises() {
        if (soundscape.state.playing || soundscape.state.pending)
            soundscape.dispatch({ kind: 'pause' });
    }
    function startTrack(path: string) {
        for (const group of groups) {
            const index = group.files.findIndex((f) => f.path === path);
            if (index >= 0) {
                pauseNoises();
                player.startQueue(group.folder, group.files, index);
                return;
            }
        }
    }
    return (
        <div className="soundscapes soundscapes--compact home-local">
            <div className="home-track">
                <Disc3 size={28} aria-hidden="true" />
                <div className="home-track-choice">
                    <small>{current ? folderBasename(current.folder) : 'Local library'}</small>
                    {first || current ? (
                        <select
                            aria-label="Track"
                            value={current?.file.path ?? ''}
                            onChange={(e) => startTrack(e.target.value)}
                        >
                            {!current && (
                                <option value="" disabled>
                                    Choose a track
                                </option>
                            )}
                            {current &&
                                !groups.some((g) =>
                                    g.files.some((f) => f.path === current.file.path),
                                ) && (
                                    <option value={current.file.path}>
                                        {trackTitle(current.file)}
                                    </option>
                                )}
                            {groups.map((g) => (
                                <optgroup key={g.folder} label={folderBasename(g.folder)}>
                                    {g.files.map((f) => (
                                        <option key={f.path} value={f.path}>
                                            {trackTitle(f)}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                    ) : loaded ? (
                        <button type="button" onClick={() => void addFolder()}>
                            <FolderPlus size={15} /> Add folder
                        </button>
                    ) : (
                        <span>Loading tracks…</span>
                    )}
                </div>
                <button
                    type="button"
                    aria-label="Next track"
                    disabled={!current || current.index + 1 >= current.queue.length}
                    onClick={() => {
                        pauseNoises();
                        player.skip(1);
                    }}
                >
                    <SkipForward size={16} />
                </button>
            </div>
            {(error || player.error) && (
                <div className="panel-error" role="alert">
                    {error || player.error}
                </div>
            )}
            <div className="soundscape-transport">
                <button
                    type="button"
                    data-home-play
                    className="soundscape-play"
                    aria-label={player.isPlaying ? 'Pause' : 'Play'}
                    disabled={!current && !first}
                    onClick={() => {
                        if (current) {
                            if (!player.isPlaying) pauseNoises();
                            player.togglePlayback();
                        } else if (first) {
                            pauseNoises();
                            player.startQueue(first.folder, first.files, 0);
                        }
                    }}
                >
                    {player.isPlaying ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <label className="soundscape-volume">
                    <Volume2 size={16} />
                    <input
                        type="range"
                        aria-label="Volume"
                        style={{ '--level': `${Math.round(volume * 100)}%` } as CSSProperties}
                        min="0"
                        max="100"
                        value={Math.round(volume * 100)}
                        onChange={(e) => player.setVolume(Number(e.target.value) / 100)}
                    />
                    <span className="soundscape-value">{Math.round(volume * 100)}%</span>
                </label>
            </div>
        </div>
    );
}
