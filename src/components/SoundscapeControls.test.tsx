import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { useSoundscape } from '../hooks/useSoundscape';
import { SoundscapeControls } from './SoundscapeControls';

const dispatch = vi.fn();
const state = {
    settings: {
        scene: 'rain' as const,
        volume: 0.5,
        mixes: {
            rain: { rain: 0.7, wind: 0.25, thunder: 0.1 },
            forest: { wind: 0.6, crickets: 0.5, rain: 0.2 },
            beach: { frequency: 0.35, size: 0.4, wind: 0.2, horns: 0 },
        },
    },
    playing: false,
    pending: false,
    error: null,
};

let playback: ReturnType<typeof useSoundscape>;
beforeEach(() => {
    dispatch.mockClear();
    playback = { ready: true, state, dispatch };
});

describe('SoundscapeControls', () => {
    it('exposes playback, scenes and independent volume alongside the active mix', async () => {
        render(<SoundscapeControls playback={playback} />);
        expect(screen.getByRole('button', { name: 'Rain' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        expect(screen.getByRole('slider', { name: 'Wind' })).toHaveValue('25');
        await userEvent.click(screen.getByRole('button', { name: 'Play Rain' }));
        expect(dispatch).toHaveBeenLastCalledWith({ kind: 'play' });
        await userEvent.click(screen.getByRole('button', { name: 'Forest' }));
        expect(dispatch).toHaveBeenLastCalledWith({ kind: 'scene', scene: 'forest' });
        fireEvent.change(screen.getByRole('slider', { name: 'Soundscape volume' }), {
            target: { value: '34' },
        });
        expect(dispatch).toHaveBeenLastCalledWith({ kind: 'volume', value: 0.34 });
    });

    it('groups playback and master volume in the transport after the scene parameters', () => {
        render(<SoundscapeControls playback={playback} />);
        const transport = screen.getByRole('group', { name: 'Soundscape playback' });
        expect(within(transport).getByRole('button', { name: 'Play Rain' })).toBeInTheDocument();
        expect(within(transport).getByRole('slider', { name: 'Soundscape volume' })).toHaveValue(
            '50',
        );
        expect(within(transport).getByText('50%')).toBeVisible();
        expect(transport.previousElementSibling).toContainElement(
            screen.getByRole('group', { name: 'Rain mix' }),
        );
    });

    it('hides the mixer from keyboard and screen-reader navigation on other music pages', () => {
        const { rerender } = render(<SoundscapeControls playback={playback} hidden />);
        expect(screen.queryByRole('region', { name: 'Soundscapes' })).toBeNull();
        rerender(<SoundscapeControls playback={playback} />);
        expect(screen.getByRole('button', { name: 'Play Rain' })).toBeVisible();
    });

    it('tunes only the selected scene and follows the active player', async () => {
        const { rerender } = render(<SoundscapeControls playback={playback} />);
        expect(screen.getByRole('slider', { name: 'Wind' })).toHaveValue('25');
        fireEvent.change(screen.getByRole('slider', { name: 'Wind' }), { target: { value: '57' } });
        expect(dispatch).toHaveBeenLastCalledWith({
            kind: 'mix',
            scene: 'rain',
            key: 'wind',
            value: 0.57,
        });
        playback = {
            ready: true,
            state: {
                ...state,
                playing: true,
                settings: { ...state.settings, scene: 'beach' },
            },
            dispatch,
        };
        rerender(<SoundscapeControls playback={playback} />);
        expect(screen.getByRole('slider', { name: /wave size/i })).toHaveValue('40');
        expect(screen.queryByRole('slider', { name: /thunder/i })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Pause Beach' }));
        expect(dispatch).toHaveBeenLastCalledWith({ kind: 'pause' });
    });

    it('changes scenes and edits the current mix from the Home widget', async () => {
        render(<SoundscapeControls compact playback={playback} />);
        fireEvent.change(screen.getByRole('slider', { name: 'Rain amount' }), {
            target: { value: '31' },
        });
        expect(dispatch).toHaveBeenLastCalledWith({
            kind: 'mix',
            scene: 'rain',
            key: 'rain',
            value: 0.31,
        });
        await userEvent.click(screen.getByRole('button', { name: 'Resume Rain' }));
        expect(dispatch).toHaveBeenCalledWith({ kind: 'play' });
        await userEvent.click(screen.getByRole('button', { name: 'Forest' }));
        expect(dispatch).toHaveBeenLastCalledWith({ kind: 'scene', scene: 'forest' });
    });

    it('disables playback while connecting and displays audio errors', () => {
        playback = {
            ready: false,
            state: { ...state, error: 'Audio unavailable' },
            dispatch,
        };
        render(<SoundscapeControls compact playback={playback} />);
        expect(screen.getByRole('button', { name: 'Resume Rain' })).toBeDisabled();
        expect(screen.getByRole('alert')).toHaveTextContent('Audio unavailable');
    });
});

it('lets the user cancel while the audio device is starting', async () => {
    playback = {
        ready: true,
        state: { ...state, pending: true },
        dispatch,
    };
    render(<SoundscapeControls compact playback={playback} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel starting Rain' }));
    expect(dispatch).toHaveBeenCalledWith({ kind: 'pause' });
});
