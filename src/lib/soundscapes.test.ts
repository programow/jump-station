import { describe, expect, it } from 'vitest';
import { DEFAULT_SOUNDSCAPE, changeSoundscape, parseSoundscapeSettings } from './soundscapes';

describe('soundscape preferences', () => {
    it('recovers old and damaged settings one control at a time', () => {
        const settings = parseSoundscapeSettings(
            JSON.stringify({
                scene: 'beach',
                volume: 7,
                mixes: { beach: { size: 0, frequency: 'invalid' } },
            }),
        );
        expect(settings.scene).toBe('beach');
        expect(settings.volume).toBe(1);
        expect(settings.mixes.beach).toEqual({ ...DEFAULT_SOUNDSCAPE.mixes.beach, size: 0 });
        expect(parseSoundscapeSettings('invalid')).toEqual(DEFAULT_SOUNDSCAPE);
    });

    it('isolates a mix change to its scene and ignores unknown controls', () => {
        const settings = changeSoundscape(DEFAULT_SOUNDSCAPE, {
            kind: 'mix',
            scene: 'forest',
            key: 'rain',
            value: 0.87,
        });
        expect(settings.mixes.forest.rain).toBe(0.87);
        expect(settings.mixes.rain).toEqual(DEFAULT_SOUNDSCAPE.mixes.rain);
        expect(
            changeSoundscape(settings, {
                kind: 'mix',
                scene: 'beach',
                key: 'rain',
                value: 1,
            }),
        ).toBe(settings);
    });
});
