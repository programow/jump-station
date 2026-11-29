// Tone's top-level entry creates a default worker and audio context on import.
// Its class entry lets the playback host own both, including the clock used for parameter changes.
import {
    Context,
    Filter,
    Gain,
    Noise,
    Oscillator,
    type ToneAudioNode,
} from 'tone/build/esm/classes.js';
import { setContext } from 'tone/build/esm/core/Global.js';
import type { SoundscapeSettings } from './soundscapes';

const FADE_SECONDS = 0.18;
const random = (min: number, max: number) => min + Math.random() * (max - min);

// Schedule both sides of a swell against the audio clock so the envelope is smooth
// even when the host window is hidden and JavaScript callbacks are delayed.
function swell(voice: Gain, at: number, peak: number, rise: number, tail: number) {
    voice.gain.cancelAndHoldAtTime(at);
    voice.gain.linearRampToValueAtTime(peak, at + rise);
    voice.gain.linearRampToValueAtTime(peak * 0.26, at + rise + tail * 0.45);
    voice.gain.linearRampToValueAtTime(0, at + rise + tail);
}

class PlayingScene {
    readonly scene: SoundscapeSettings['scene'];
    private settings: SoundscapeSettings;
    private readonly nodes: ToneAudioNode[] = [];
    private readonly sources: (Noise | Oscillator)[] = [];
    private readonly timers = new Set<ReturnType<typeof setTimeout>>();
    private readonly output = this.keep(new Gain(0)).toDestination();
    private adjustScene: () => void = () => {};
    private readonly wind: Gain;
    private stopped = false;

    constructor(
        private readonly context: Context,
        settings: SoundscapeSettings,
    ) {
        this.settings = settings;
        this.scene = settings.scene;
        try {
            const wind = this.noise('pink', 'bandpass', 450);
            this.wind = wind.level;
            this.repeat(() => {
                const seconds = random(1.2, 4.8);
                wind.filter.frequency.rampTo(random(240, 840), seconds);
                return seconds;
            });
            this.buildSceneLayers();
            this.update(settings);
        } catch (error) {
            this.dispose();
            throw error;
        }
    }

    private value(key: string) {
        return this.settings.mixes[this.scene][key] ?? 0;
    }

    private keep<T extends ToneAudioNode>(node: T): T {
        this.nodes.push(node);
        return node;
    }

    private noise(
        color: 'pink' | 'brown' | 'white',
        type: BiquadFilterType,
        cutoff: number,
        destination = this.output,
    ) {
        const level = this.keep(new Gain(0)).connect(destination);
        const filter = this.keep(new Filter({ type, frequency: cutoff, Q: 0.65 })).connect(level);
        const source = this.keep(new Noise(color)).connect(filter);
        this.sources.push(source);
        source.start();
        return { level, filter };
    }

    private tone(type: 'sine' | 'triangle', pitch: number) {
        const level = this.keep(new Gain(0)).connect(this.output);
        const osc = this.keep(new Oscillator(pitch, type)).connect(level);
        this.sources.push(osc);
        osc.start();
        return { level, osc };
    }

    // A scene has a fixed number of voices. Each event reuses its voice and
    // chooses the next delay, so a long listening session accumulates no nodes.
    private repeat(event: (at: number) => number) {
        const run = () => {
            const seconds = event(this.context.now());
            const timer = setTimeout(() => {
                this.timers.delete(timer);
                run();
            }, seconds * 1000);
            this.timers.add(timer);
        };
        run();
    }

    private buildSceneLayers() {
        if (this.scene === 'beach') {
            this.addBeach();
            return;
        }
        const wash = this.noise('pink', 'highpass', 1200);
        const drops = this.noise('white', 'bandpass', 3600);
        this.adjustScene = () => {
            const rain = this.value('rain');
            wash.level.gain.rampTo(rain ** 1.5 * 0.65, 0.2);
            wash.filter.frequency.rampTo(2100 - rain * 1350, 0.3);
        };
        this.repeat((at) => {
            const rain = this.value('rain');
            if (rain > 0) {
                drops.filter.frequency.setValueAtTime(random(1700, 5700), at);
                swell(
                    drops.level,
                    at,
                    random(0.025, 0.09) * Math.sqrt(rain),
                    0.004,
                    random(0.016, 0.065),
                );
            }
            return rain ? random(0.09, 0.38) / (0.3 + rain) : 1;
        });
        if (this.scene === 'rain') this.addThunder();
        else this.addCrickets();
    }

    private addThunder() {
        const rumble = this.noise('brown', 'lowpass', 165);
        this.repeat((at) => {
            const amount = this.value('thunder');
            // Checking an event probability keeps the frequency slider responsive
            // even when it was previously at zero.
            if (Math.random() >= amount * 0.24) return 1.8;
            const duration = random(2.2, 5.3);
            rumble.filter.frequency.setValueAtTime(random(130, 250), at);
            rumble.filter.frequency.rampTo(75, duration, at);
            swell(rumble.level, at, random(0.32, 0.64), random(0.15, 0.65), duration);
            return duration + random(3, 8);
        });
    }

    private addCrickets() {
        const chirp = this.tone('sine', 4100);
        this.repeat((at) => {
            const amount = this.value('crickets');
            if (!amount) return 0.8;
            const pitch = random(3600, 4700);
            const count = Math.floor(random(2, 6));
            for (let i = 0; i < count; i++) {
                const pulse = at + i * 0.051;
                chirp.osc.frequency.setValueAtTime(pitch + i * 16, pulse);
                swell(chirp.level, pulse, 0.036 * amount, 0.009, 0.024);
            }
            return count * 0.051 + random(0.18, 0.86) / (0.25 + amount);
        });
    }

    private addBeach() {
        const waves = this.keep(new Gain(0)).connect(this.output);
        this.adjustScene = () => waves.gain.rampTo(this.value('size'), 0.2);
        const surge = this.noise('brown', 'lowpass', 850, waves);
        const foam = this.noise('pink', 'highpass', 1500, waves);
        const horn = this.tone('triangle', 104);
        this.repeat((at) => {
            const size = this.value('size');
            const period = (9.2 - 6.3 * this.value('frequency')) * random(0.86, 1.14);
            const rise = period * (0.16 + 0.14 * size);
            const tail = period * (0.25 + 0.33 * size);
            surge.filter.frequency.rampTo(380 + size * random(480, 1250), rise, at);
            swell(surge.level, at, random(0.47, 0.76), rise, tail);
            swell(foam.level, at + rise * 0.8, random(0.25, 0.48), 0.14, tail * 0.96);
            return period;
        });
        this.repeat((at) => {
            const amount = this.value('horns');
            if (Math.random() >= amount * 0.16) return 2;
            horn.osc.frequency.setValueAtTime(random(91, 119), at);
            swell(horn.level, at, random(0.045, 0.077), 0.52, random(1.3, 2.7));
            return random(7, 16);
        });
    }

    update(settings: SoundscapeSettings) {
        this.settings = settings;
        this.output.gain.rampTo(settings.volume, FADE_SECONDS);
        this.wind.gain.rampTo(this.value('wind') * 0.74, 0.2);
        this.adjustScene();
    }

    fadeOut() {
        for (const timer of this.timers) clearTimeout(timer);
        this.timers.clear();
        this.output.gain.rampTo(0, FADE_SECONDS);
    }

    dispose() {
        if (this.stopped) return;
        this.stopped = true;
        for (const timer of this.timers) clearTimeout(timer);
        for (const source of this.sources) source.stop(this.context.immediate());
        for (const node of this.nodes.reverse()) node.dispose();
        this.timers.clear();
    }
}

export class SoundscapeAudio {
    private context: Context | null = null;
    private wanted: SoundscapeSettings | null = null;
    private active: PlayingScene | null = null;
    private readonly fading = new Map<PlayingScene, ReturnType<typeof setTimeout>>();

    async start(settings: SoundscapeSettings) {
        if (!this.context) {
            this.context = new Context({ clockSource: 'timeout', latencyHint: 'playback' });
            setContext(this.context);
        }
        const context = this.context;
        this.wanted = settings;
        try {
            await context.resume();
            if (context === this.context && this.wanted) this.play(this.wanted);
        } catch (error) {
            if (context !== this.context || !this.wanted) return;
            this.dispose();
            throw error;
        }
    }

    update(settings: SoundscapeSettings) {
        if (!this.wanted) return;
        this.wanted = settings;
        if (this.active) this.play(settings);
    }

    private play(settings: SoundscapeSettings) {
        if (!this.context) return;
        if (this.active?.scene === settings.scene) {
            this.active.update(settings);
            return;
        }
        this.retire();
        this.active = new PlayingScene(this.context, settings);
    }

    private retire() {
        const previous = this.active;
        if (!previous) return;
        this.active = null;
        previous.fadeOut();
        // Tone schedules ramps slightly ahead of the hardware clock.
        const delay = ((this.context?.lookAhead ?? 0.1) + FADE_SECONDS + 0.05) * 1000;
        this.fading.set(
            previous,
            setTimeout(() => {
                previous.dispose();
                this.fading.delete(previous);
                if (!this.wanted && !this.fading.size) this.close();
            }, delay),
        );
    }

    stop() {
        this.wanted = null;
        this.retire();
        if (!this.fading.size) this.close();
    }

    private close() {
        this.context?.dispose();
        this.context = null;
    }

    dispose() {
        this.wanted = null;
        this.active?.dispose();
        this.active = null;
        for (const [scene, timer] of this.fading) {
            clearTimeout(timer);
            scene.dispose();
        }
        this.fading.clear();
        this.close();
    }
}
