import { Check, CloudRain, Pause, Play, Trees, Volume2, Waves } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { useSoundscape } from '../hooks/useSoundscape';
import { SCENES, type Scene } from '../lib/soundscapes';
import './SoundscapeControls.css';

const sceneIcons = { rain: CloudRain, forest: Trees, beach: Waves };
const scenes: Scene[] = ['rain', 'forest', 'beach'];

export function SoundscapeControls({
    playback,
    compact = false,
    hidden = false,
    onStart,
}: {
    playback: ReturnType<typeof useSoundscape>;
    compact?: boolean;
    hidden?: boolean;
    onStart?: () => void;
}) {
    const { state, ready, dispatch } = playback;
    const { settings, playing, pending, error } = state;
    const { scene, mixes } = settings;
    const { label, controls } = SCENES[scene];
    const action = playing ? 'Pause' : compact ? 'Resume' : 'Play';
    const playLabel = pending ? `Cancel starting ${label}` : `${action} ${label}`;
    const PlaybackIcon = playing || pending ? Pause : Play;
    const volume = Math.round(settings.volume * 100);

    return (
        <section
            className={compact ? 'soundscapes soundscapes--compact' : 'soundscapes'}
            aria-label="Soundscapes"
            data-scene={scene}
            hidden={hidden}
        >
            <div className="soundscape-workspace">
                <div className="soundscape-mixer">
                    <div className="soundscape-picker">
                        {!compact && <h2>Scenes</h2>}
                        <fieldset className="soundscape-scenes" aria-label="Scene">
                            {scenes.map((id) => {
                                const Icon = sceneIcons[id];
                                return (
                                    <button
                                        key={id}
                                        type="button"
                                        data-scene={id}
                                        aria-pressed={id === scene}
                                        disabled={!ready}
                                        onClick={() => dispatch({ kind: 'scene', scene: id })}
                                    >
                                        {id === scene && (
                                            <Check
                                                className="scene-check"
                                                size={13}
                                                aria-hidden="true"
                                            />
                                        )}
                                        <Icon
                                            className="scene-icon"
                                            size={32}
                                            strokeWidth={1.5}
                                            aria-hidden="true"
                                        />
                                        {SCENES[id].label}
                                    </button>
                                );
                            })}
                        </fieldset>
                    </div>
                    <fieldset className="soundscape-mix" aria-label={`${label} mix`}>
                        {!compact && <h2>{label} mix</h2>}
                        {Object.entries(controls).map(([key, name]) => {
                            const percent = Math.round((mixes[scene][key] ?? 0) * 100);
                            return (
                                <label key={key}>
                                    <span>
                                        {compact
                                            ? ({
                                                  thunder: 'Thunder',
                                                  rain: 'Rain',
                                                  frequency: 'Frequency',
                                                  horns: 'Horns',
                                              }[key] ?? name)
                                            : name}
                                    </span>
                                    <span className="soundscape-value" aria-hidden="true">
                                        {percent}%
                                    </span>
                                    <input
                                        type="range"
                                        aria-label={name}
                                        min={0}
                                        max={100}
                                        value={percent}
                                        aria-valuetext={`${percent}%`}
                                        style={{ '--level': `${percent}%` } as CSSProperties}
                                        disabled={!ready}
                                        onChange={(e) =>
                                            dispatch({
                                                kind: 'mix',
                                                scene,
                                                key,
                                                value: Number(e.target.value) / 100,
                                            })
                                        }
                                    />
                                </label>
                            );
                        })}
                    </fieldset>
                </div>
                {error && (
                    <div className="panel-error" role="alert">
                        {error}
                    </div>
                )}
            </div>
            <fieldset className="soundscape-transport" aria-label="Soundscape playback">
                <button
                    type="button"
                    className="soundscape-play"
                    aria-label={playLabel}
                    title={playLabel}
                    disabled={!ready}
                    data-home-play={compact || undefined}
                    onClick={() => {
                        if (!playing && !pending) onStart?.();
                        dispatch({ kind: playing || pending ? 'pause' : 'play' });
                    }}
                >
                    <PlaybackIcon size={17} fill="currentColor" aria-hidden="true" />
                </button>
                {!compact && (
                    <div className="soundscape-now">
                        <strong>{label}</strong>
                        <span>{pending ? 'Starting…' : playing ? 'Playing' : 'Paused'}</span>
                    </div>
                )}
                <label className="soundscape-volume">
                    <Volume2 size={16} aria-hidden="true" />
                    <input
                        type="range"
                        aria-label="Soundscape volume"
                        min={0}
                        max={100}
                        value={volume}
                        aria-valuetext={`${volume}%`}
                        style={{ '--level': `${volume}%` } as CSSProperties}
                        disabled={!ready}
                        onChange={(e) =>
                            dispatch({ kind: 'volume', value: Number(e.target.value) / 100 })
                        }
                    />
                    <span className="soundscape-value" aria-hidden="true">
                        {volume}%
                    </span>
                </label>
            </fieldset>
        </section>
    );
}
