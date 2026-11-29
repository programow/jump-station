import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundscapeAudio } from './soundscapeAudio';
import type { SoundscapeSettings } from './soundscapes';

const tone = vi.hoisted(() => {
    const nodes: Node[] = [];
    class Node {
        args: unknown[];
        constructor(...args: unknown[]) {
            this.args = args;
            nodes.push(this);
        }
        gain = {
            rampTo: vi.fn(),
            cancelAndHoldAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            setValueAtTime: vi.fn(),
        };
        frequency = { rampTo: vi.fn(), setValueAtTime: vi.fn() };
        start = vi.fn(() => this);
        stop = vi.fn(() => this);
        dispose = vi.fn();
        connect = vi.fn(() => this);
        toDestination = vi.fn(() => this);
    }
    class Noise extends Node {}
    class Oscillator extends Node {}
    class Filter extends Node {}
    class Gain extends Node {}
    const resume = vi.fn(async () => {});
    class Context {
        resume = resume;
        dispose = vi.fn();
        now = () => Date.now() / 1000;
        immediate = this.now;
    }
    return { nodes, Noise, Oscillator, Filter, Gain, resume, Context };
});

vi.mock('tone/build/esm/classes.js', () => tone);
vi.mock('tone/build/esm/core/Global.js', () => ({ setContext: vi.fn() }));

const settings: SoundscapeSettings = {
    scene: 'rain',
    volume: 0.4,
    mixes: {
        rain: { rain: 0.5, wind: 0.2, thunder: 0 },
        forest: { wind: 0.3, crickets: 0.5, rain: 0 },
        beach: { frequency: 0.5, size: 0.6, wind: 0.2, horns: 0 },
    },
};

describe('procedural soundscape playback', () => {
    let player: SoundscapeAudio;
    beforeEach(() => {
        vi.useFakeTimers();
        tone.nodes.length = 0;
        player = new SoundscapeAudio();
    });
    afterEach(() => {
        player.dispose();
        vi.useRealTimers();
    });

    it('does not create voices if stopped while the webview is unlocking audio', async () => {
        let unlock = () => {};
        tone.resume.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    unlock = resolve;
                }),
        );
        const pending = player.start(settings);
        player.stop();
        unlock();
        await pending;
        expect(tone.nodes).toHaveLength(0);
    });

    it('fades volume in place, crossfades scenes, and releases voices and timers on stop', async () => {
        await player.start(settings);
        const rainNodes = [...tone.nodes];
        expect(rainNodes.some((n) => n instanceof tone.Noise)).toBe(true);
        player.update({ ...settings, volume: 0 });
        expect(tone.nodes).toHaveLength(rainNodes.length);
        const master = rainNodes.find((n) => n.toDestination.mock.calls.length);
        expect(master?.gain.rampTo).toHaveBeenLastCalledWith(0, expect.any(Number));

        player.update({ ...settings, scene: 'forest' });
        expect(tone.nodes.slice(rainNodes.length).some((n) => n instanceof tone.Oscillator)).toBe(
            true,
        );
        vi.advanceTimersByTime(2000);
        expect(rainNodes.every((n) => n.dispose.mock.calls.length === 1)).toBe(true);

        player.stop();
        vi.advanceTimersByTime(2000);
        expect(tone.nodes.every((n) => n.dispose.mock.calls.length === 1)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('changes the level of the current wave before the next wave arrives', async () => {
        await player.start({ ...settings, scene: 'beach' });
        const levels = tone.nodes.filter(
            (node) => node instanceof tone.Gain && !node.toDestination.mock.calls.length,
        );
        for (const node of levels) node.gain.rampTo.mockClear();
        player.update({
            ...settings,
            scene: 'beach',
            mixes: { ...settings.mixes, beach: { ...settings.mixes.beach, size: 0 } },
        });
        expect(
            levels.some((node) => node.gain.rampTo.mock.calls.some((call) => call[0] === 0)),
        ).toBe(true);
    });

    it('schedules recurring surf envelopes without allocating more voices over time', async () => {
        await player.start({ ...settings, scene: 'beach' });
        const count = tone.nodes.length;
        const rampCount = () =>
            tone.nodes.reduce(
                (n, node) => n + node.gain.linearRampToValueAtTime.mock.calls.length,
                0,
            );
        const initial = rampCount();
        vi.advanceTimersByTime(30000);
        expect(rampCount()).toBeGreaterThan(initial);
        expect(tone.nodes).toHaveLength(count);
    });
});
