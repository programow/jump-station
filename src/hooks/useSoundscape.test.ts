import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSoundscape } from './useSoundscape';

const mock = vi.hoisted(() => ({
    start: vi.fn(async (_: unknown) => {}),
    update: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
    get: vi.fn(async (): Promise<string | null> => null),
    set: vi.fn(async () => {}),
}));
vi.mock('../lib/soundscapeAudio', () => ({
    SoundscapeAudio: class {
        start = mock.start;
        update = mock.update;
        stop = mock.stop;
        dispose = mock.dispose;
    },
}));
vi.mock('../lib/settings', () => ({ getAppState: mock.get, setAppState: mock.set }));
beforeEach(() => {
    vi.clearAllMocks();
});

it('loads the saved mix, edits it during playback and pauses on demand', async () => {
    mock.get.mockResolvedValueOnce(JSON.stringify({ scene: 'beach', volume: 0.31 }));
    const player = renderHook(useSoundscape);
    await waitFor(() => expect(player.result.current.ready).toBe(true));
    act(() => player.result.current.dispatch({ kind: 'play' }));
    await waitFor(() => expect(player.result.current.state.playing).toBe(true));
    expect(mock.start).toHaveBeenCalledOnce();
    expect(mock.start).toHaveBeenCalledWith(
        expect.objectContaining({ scene: 'beach', volume: 0.31 }),
    );
    act(() =>
        player.result.current.dispatch({ kind: 'mix', scene: 'beach', key: 'size', value: 0.92 }),
    );
    await waitFor(() => expect(mock.set).toHaveBeenCalled());
    expect(player.result.current.state.settings.mixes.beach.size).toBe(0.92);
    expect(mock.stop).not.toHaveBeenCalled();
    act(() => player.result.current.dispatch({ kind: 'pause' }));
    expect(player.result.current.state.playing).toBe(false);
    expect(mock.stop).toHaveBeenCalledOnce();
});

it('does not report playback after a pending start is cancelled', async () => {
    let finish!: () => void;
    mock.start.mockImplementationOnce(
        () =>
            new Promise<void>((resolve) => {
                finish = resolve;
            }),
    );
    const host = renderHook(useSoundscape);
    await waitFor(() => expect(host.result.current.ready).toBe(true));
    act(() => host.result.current.dispatch({ kind: 'play' }));
    await waitFor(() => expect(mock.start).toHaveBeenCalled());
    act(() => host.result.current.dispatch({ kind: 'pause' }));
    await act(async () => finish());
    expect(host.result.current.state.playing).toBe(false);
    expect(host.result.current.state.pending).toBe(false);
});

it('saves the latest mix after a burst of changes while an earlier write is pending', async () => {
    let finish!: () => void;
    mock.set.mockImplementationOnce(
        () =>
            new Promise<void>((resolve) => {
                finish = resolve;
            }),
    );
    const host = renderHook(useSoundscape);
    await waitFor(() => expect(host.result.current.ready).toBe(true));
    act(() => {
        for (const value of [0.1, 0.2, 0.3])
            host.result.current.dispatch({ kind: 'volume', value });
        host.result.current.dispatch({ kind: 'scene', scene: 'beach' });
    });
    expect(mock.set).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(mock.set).toHaveBeenCalledTimes(2);
    expect(mock.set).toHaveBeenLastCalledWith(
        'soundscape_settings',
        JSON.stringify(host.result.current.state.settings),
    );
});

it('recovers from an audio failure when switching scenes and can play the selected scene again', async () => {
    const host = renderHook(useSoundscape);
    await waitFor(() => expect(host.result.current.ready).toBe(true));
    act(() => host.result.current.dispatch({ kind: 'play' }));
    await waitFor(() => expect(host.result.current.state.playing).toBe(true));
    mock.update.mockImplementationOnce(() => {
        throw new Error('audio device lost');
    });
    act(() => host.result.current.dispatch({ kind: 'scene', scene: 'forest' }));
    expect(host.result.current.state.playing).toBe(false);
    expect(host.result.current.state.error).toMatch(/audio device lost/);
    expect(host.result.current.state.settings.scene).toBe('forest');
    act(() => host.result.current.dispatch({ kind: 'play' }));
    await waitFor(() => expect(host.result.current.state.playing).toBe(true));
});
