import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
    ArrowLeft,
    AudioLines,
    ChevronDown,
    ChevronRight,
    Disc3,
    FolderClosed,
    FolderPlus,
    Music2,
    Pause,
    Play,
    SkipBack,
    SkipForward,
    Volume2,
    X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    type MusicFile,
    addMusicFolder,
    folderBasename,
    getMusicFolders,
    listMusicFiles,
    removeMusicFolder,
    trackTitle,
} from '../lib/music';
import { useMusic } from './MusicProvider';
export { MusicProvider } from './MusicProvider';
import { SoundscapeControls } from './SoundscapeControls';
import './MusicPanel.css';

type MusicPage = 'soundscapes' | 'library';

function formatTime(secs: number): string {
    if (!Number.isFinite(secs) || secs < 0) return '0:00';
    const total = Math.floor(secs);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

export function MusicPanel({ compact = false }: { compact?: boolean } = {}) {
    const player = useMusic();
    const { current, currentTime, duration, volume, isPlaying, startQueue } = player;
    const [page, setPage] = useState<MusicPage | null>(null);
    const origin = useRef<MusicPage | null>(null);
    const panel = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!origin.current) return;
        const destination = page ? 'back' : origin.current;
        panel.current
            ?.querySelector<HTMLButtonElement>(`[data-music-nav="${destination}"]`)
            ?.focus();
    }, [page]);
    const openPage = (next: MusicPage) => {
        origin.current = next;
        setPage(next);
    };

    const [folders, setFolders] = useState<string[]>([]);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [filesByFolder, setFilesByFolder] = useState<Map<string, MusicFile[]>>(new Map());
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let mounted = true;
        void getMusicFolders()
            .then((items) => {
                if (mounted) setFolders(items);
            })
            .catch(() => {
                if (mounted) setError('Could not load music folders.');
            });
        return () => {
            mounted = false;
        };
    }, []);

    const loadFolderFiles = useCallback(async (folder: string) => {
        try {
            const files = await listMusicFiles(folder);
            setFilesByFolder((prev) => new Map(prev).set(folder, files));
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    }, []);

    const toggleFolder = (folder: string) => {
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(folder)) {
                next.delete(folder);
            } else {
                next.add(folder);
                if (!filesByFolder.has(folder)) void loadFolderFiles(folder);
            }
            return next;
        });
    };

    const handleAddFolder = async () => {
        const picked = await openDialog({ directory: true, multiple: false });
        if (typeof picked !== 'string') return;
        const next = await addMusicFolder(picked);
        setFolders(next);
        setExpanded((prev) => new Set(prev).add(picked));
        void loadFolderFiles(picked);
    };

    const handleRemoveFolder = async (folder: string) => {
        const next = await removeMusicFolder(folder);
        setFolders(next);
        if (current?.folder === folder) player.stop();
    };

    const queueRemaining = current ? current.queue.length - current.index - 1 : 0;

    const showLibrary = compact || page === 'library';

    return (
        <div
            ref={panel}
            className={`panel-content music-panel ${compact ? 'music-panel--home' : 'music-panel--page'}`}
        >
            {!compact &&
                (page ? (
                    <div className="music-page-nav">
                        <button
                            type="button"
                            data-music-nav="back"
                            aria-label="Back to Music"
                            onClick={() => setPage(null)}
                        >
                            <ArrowLeft size={15} /> Music
                        </button>
                        <ChevronRight size={13} aria-hidden="true" />
                        <h2>{page === 'library' ? 'Local music' : 'Soundscapes'}</h2>
                    </div>
                ) : (
                    <nav className="music-destinations" aria-label="Music">
                        <button
                            type="button"
                            data-music-nav="soundscapes"
                            aria-label="Soundscapes"
                            onClick={() => openPage('soundscapes')}
                        >
                            <AudioLines size={26} aria-hidden="true" />
                            <span>
                                <strong>Soundscapes</strong>
                                <small>Rain · Forest · Beach</small>
                            </span>
                            <ChevronRight size={18} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            data-music-nav="library"
                            aria-label="Local music"
                            onClick={() => openPage('library')}
                        >
                            <Disc3 size={26} aria-hidden="true" />
                            <span>
                                <strong>Local music</strong>
                                <small>
                                    {current
                                        ? trackTitle(current.file)
                                        : `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`}
                                </small>
                            </span>
                            <ChevronRight size={18} aria-hidden="true" />
                        </button>
                    </nav>
                ))}
            <SoundscapeControls
                playback={player.soundscape}
                compact={compact}
                hidden={!compact && page !== 'soundscapes'}
            />
            {showLibrary && (
                <>
                    <div className="panel-actions">
                        <span>{compact ? 'Library' : 'Folders'}</span>
                        <button
                            type="button"
                            aria-label="Add folder"
                            title="Add music folder"
                            className="panel-approve-all"
                            onClick={() =>
                                void handleAddFolder().catch((err) => setError(String(err)))
                            }
                        >
                            <FolderPlus size={16} aria-hidden="true" />
                            {!compact && 'Add folder'}
                        </button>
                    </div>
                    {(error || player.error) && (
                        <div className="panel-error" role="alert">
                            {error || player.error}
                        </div>
                    )}
                    <div className="music-folders">
                        {folders.length === 0 ? (
                            <div className="library-empty">
                                {!compact && (
                                    <Disc3 size={48} strokeWidth={1.2} aria-hidden="true" />
                                )}
                                <span>No music folders yet.</span>
                            </div>
                        ) : (
                            folders.map((folder) => {
                                const isOpen = expanded.has(folder);
                                const files = filesByFolder.get(folder);
                                return (
                                    <section key={folder} className="music-folder">
                                        <div className="music-folder-header">
                                            <button
                                                type="button"
                                                className="music-folder-toggle"
                                                aria-expanded={isOpen}
                                                onClick={() => toggleFolder(folder)}
                                            >
                                                <FolderClosed size={17} aria-hidden="true" />
                                                {isOpen ? (
                                                    <ChevronDown size={13} aria-hidden="true" />
                                                ) : (
                                                    <ChevronRight size={13} aria-hidden="true" />
                                                )}
                                                <span className="music-folder-name">
                                                    {folderBasename(folder)}
                                                </span>
                                                {files ? (
                                                    <span className="pr-count">{files.length}</span>
                                                ) : null}
                                            </button>
                                            <button
                                                type="button"
                                                className="settings-danger music-folder-remove"
                                                aria-label={`Remove ${folderBasename(folder)}`}
                                                onClick={() =>
                                                    void handleRemoveFolder(folder).catch((err) =>
                                                        setError(String(err)),
                                                    )
                                                }
                                            >
                                                <X size={14} aria-hidden="true" />
                                            </button>
                                        </div>
                                        {isOpen ? (
                                            files == null ? (
                                                <div className="panel-empty">Loading…</div>
                                            ) : files.length === 0 ? (
                                                <div className="panel-empty">
                                                    No audio files here.
                                                </div>
                                            ) : (
                                                <ul className="music-file-list">
                                                    {files.map((file, i) => {
                                                        const playing =
                                                            current?.file.path === file.path;
                                                        return (
                                                            <li key={file.path}>
                                                                <button
                                                                    type="button"
                                                                    className={
                                                                        playing
                                                                            ? 'music-file is-playing'
                                                                            : 'music-file'
                                                                    }
                                                                    onClick={() =>
                                                                        startQueue(folder, files, i)
                                                                    }
                                                                >
                                                                    <Music2
                                                                        size={14}
                                                                        aria-hidden="true"
                                                                    />
                                                                    <span className="pr-title">
                                                                        {trackTitle(file)}
                                                                    </span>
                                                                </button>
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )
                                        ) : null}
                                    </section>
                                );
                            })
                        )}
                    </div>
                    {current ? (
                        <div className="music-bar">
                            <div className="music-bar-meta">
                                <Disc3 className="home-record" size={40} aria-hidden="true" />
                                <div className="music-bar-title">{trackTitle(current.file)}</div>
                                <div className="music-bar-sub">
                                    {folderBasename(current.folder)}
                                    {queueRemaining > 0 ? ` · ${queueRemaining} more` : ''}
                                </div>
                            </div>
                            <div className="music-bar-controls">
                                <button
                                    type="button"
                                    onClick={() => player.skip(-1)}
                                    aria-label="Previous track"
                                    disabled={current.index === 0}
                                >
                                    <SkipBack size={16} />
                                </button>
                                <button
                                    type="button"
                                    onClick={player.togglePlayback}
                                    aria-label={isPlaying ? 'Pause' : 'Play'}
                                    className="music-bar-play"
                                >
                                    {isPlaying ? <Pause size={17} /> : <Play size={17} />}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => player.skip(1)}
                                    aria-label="Next track"
                                    disabled={current.index >= current.queue.length - 1}
                                >
                                    <SkipForward size={16} />
                                </button>
                            </div>
                            <div className="music-bar-scrub">
                                <input
                                    type="range"
                                    min={0}
                                    max={Number.isFinite(duration) ? duration : 0}
                                    step={0.1}
                                    value={Number.isFinite(currentTime) ? currentTime : 0}
                                    onChange={(event) => player.seek(Number(event.target.value))}
                                    aria-label="Seek"
                                />
                                <span className="music-bar-time">
                                    {formatTime(currentTime)} / {formatTime(duration)}
                                </span>
                            </div>
                            <div className="music-bar-volume">
                                <Volume2 size={16} aria-hidden="true" />
                                <input
                                    type="range"
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    value={volume}
                                    onChange={(event) =>
                                        player.setVolume(Number(event.target.value))
                                    }
                                    aria-label="Volume"
                                    aria-valuetext={`${Math.round(volume * 100)}%`}
                                />
                                <span>{Math.round(volume * 100)}%</span>
                            </div>
                        </div>
                    ) : null}
                </>
            )}
        </div>
    );
}
