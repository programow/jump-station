import { fireEvent, render as renderView, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
    convertFileSrc: (p: string) => `asset://${p}`,
    invoke: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
    open: vi.fn(),
}));
vi.mock('../lib/music', () => ({
    DEFAULT_MUSIC_VOLUME: 0.8,
    getMusicFolders: vi.fn(async () => []),
    getMusicVolume: vi.fn(async () => 0.8),
    addMusicFolder: vi.fn(),
    removeMusicFolder: vi.fn(),
    listMusicFiles: vi.fn(),
    setMusicVolume: vi.fn(),
    folderBasename: (p: string) => {
        const t = p.replace(/\/+$/, '');
        const i = t.lastIndexOf('/');
        return i >= 0 ? t.slice(i + 1) : t;
    },
    trackTitle: (f: { name: string }) => {
        const dot = f.name.lastIndexOf('.');
        return dot > 0 ? f.name.slice(0, dot) : f.name;
    },
    queueFromIndex: (files: { name: string; path: string }[], i: number) => files.slice(i),
}));

const sound = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock('../lib/soundscapeAudio', () => ({
    SoundscapeAudio: class {
        start = sound.start;
        stop = sound.stop;
        dispose() {}
    },
}));

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import * as music from '../lib/music';
import { MusicPanel, MusicProvider } from './MusicPanel';

import { getAppState, setAppState } from '../lib/settings';
const render = (view: React.ReactElement) => renderView(view, { wrapper: MusicProvider });

beforeEach(() => {
    localStorage.clear();
    vi.mocked(music.getMusicFolders).mockReset();
    vi.mocked(music.getMusicFolders).mockResolvedValue([]);
    vi.mocked(music.getMusicVolume).mockReset();
    vi.mocked(music.getMusicVolume).mockResolvedValue(0.8);
    vi.mocked(music.addMusicFolder).mockReset();
    vi.mocked(music.removeMusicFolder).mockReset();
    vi.mocked(music.listMusicFiles).mockReset();
    vi.mocked(music.setMusicVolume).mockReset();
    vi.mocked(openDialog).mockReset();
});

describe('MusicPanel', () => {
    it('opens one full page at a time and restores focus to its card on Back', async () => {
        const { container } = render(<MusicPanel />);
        const hostAudio = container.querySelector('audio');
        expect(screen.queryByRole('slider', { name: 'Soundscape volume' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add folder' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Soundscapes' }));
        expect(screen.getByRole('slider', { name: 'Soundscape volume' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Add folder' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Back to Music' }));
        expect(screen.getByRole('button', { name: 'Soundscapes' })).toHaveFocus();
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        expect(screen.queryByRole('slider', { name: 'Soundscape volume' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Add folder' })).toBeVisible();
        expect(container.querySelector('audio')).toBe(hostAudio);
        await userEvent.click(screen.getByRole('button', { name: 'Back to Music' }));
        expect(screen.getByRole('button', { name: 'Local music' })).toHaveFocus();
    });

    it('keeps direct access to both players on Home', async () => {
        render(<MusicPanel compact />);
        await waitFor(() =>
            expect(screen.getByRole('slider', { name: 'Soundscape volume' })).toBeEnabled(),
        );
        await userEvent.click(screen.getByRole('button', { name: 'Music' }));
        expect(await screen.findByRole('button', { name: 'Add folder' })).toBeVisible();
        expect(screen.queryByRole('slider', { name: 'Soundscape volume' })).toBeNull();
        expect(await getAppState('last-audio-source')).toBeNull();
    });

    it('shows the empty state when there are no folders yet', async () => {
        render(<MusicPanel />);
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        expect(await screen.findByText(/no music folders yet/i)).toBeInTheDocument();
    });

    it('adds a folder via the dialog and lists its files when expanded', async () => {
        vi.mocked(openDialog).mockResolvedValue('/library/Coding');
        vi.mocked(music.addMusicFolder).mockResolvedValue(['/library/Coding']);
        vi.mocked(music.listMusicFiles).mockResolvedValue([
            { name: 'a.mp3', path: '/library/Coding/a.mp3' },
            { name: 'b.mp3', path: '/library/Coding/b.mp3' },
        ]);
        render(<MusicPanel />);
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        await screen.findByText(/no music folders yet/i);
        await userEvent.click(screen.getByRole('button', { name: /add folder/i }));
        expect(openDialog).toHaveBeenCalledWith({ directory: true, multiple: false });
        expect(music.addMusicFolder).toHaveBeenCalledWith('/library/Coding');

        // Folder is auto-expanded after add, so its files appear.
        await waitFor(() => expect(music.listMusicFiles).toHaveBeenCalled());
        expect(await screen.findByText('a')).toBeInTheDocument();
        expect(screen.getByText('b')).toBeInTheDocument();
    });

    it('starts playing the chosen file when a track is clicked', async () => {
        vi.mocked(music.getMusicFolders).mockResolvedValue(['/library/Coding']);
        vi.mocked(music.listMusicFiles).mockResolvedValue([
            { name: 'a.mp3', path: '/library/Coding/a.mp3' },
            { name: 'b.mp3', path: '/library/Coding/b.mp3' },
        ]);
        render(<MusicPanel />);
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        await userEvent.click(await screen.findByRole('button', { name: /^coding/i }));
        const trackBtn = await screen.findByRole('button', { name: /^a$/i });
        await userEvent.click(trackBtn);
        // The playback bar's controls render only when something is queued.
        expect(await screen.findByRole('button', { name: /previous track/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /next track/i })).toBeInTheDocument();
    });

    it('keeps the playing track while moving between the library, other pages and Home', async () => {
        const song = { name: 'Night Drive.mp3', path: '/tracks/Night Drive.mp3' };
        vi.mocked(music.getMusicFolders).mockResolvedValue(['/tracks']);
        vi.mocked(music.listMusicFiles).mockResolvedValue([song]);
        const { container, rerender } = render(<MusicPanel />);
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        await userEvent.click(await screen.findByRole('button', { name: 'tracks' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Night Drive' }));
        const audio = container.querySelector('audio');
        expect(audio?.src).toContain('Night');
        if (audio) fireEvent.playing(audio);
        rerender(<p>Another page</p>);
        expect(container.querySelector('audio')).toBe(audio);
        rerender(<MusicPanel compact />);
        expect(await screen.findByRole('button', { name: 'Next track' })).toBeVisible();
        expect(screen.getByRole('combobox', { name: 'Track' })).toHaveValue(song.path);
        expect(container.querySelectorAll('audio')).toHaveLength(1);
    });

    it('removes a folder when its × button is clicked', async () => {
        vi.mocked(music.getMusicFolders).mockResolvedValue(['/library/Coding']);
        vi.mocked(music.removeMusicFolder).mockResolvedValue([]);
        render(<MusicPanel />);
        await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
        const remove = await screen.findByRole('button', { name: /remove coding/i });
        await userEvent.click(remove);
        expect(music.removeMusicFolder).toHaveBeenCalledWith('/library/Coding');
    });
});

it('uses Space for the loaded track across pages and leaves text entry and dialogs alone', async () => {
    const song = { name: 'Night Drive.mp3', path: '/tracks/Night Drive.mp3' };
    vi.mocked(music.getMusicFolders).mockResolvedValue(['/tracks']);
    vi.mocked(music.listMusicFiles).mockResolvedValue([song]);
    const view = renderView(
        <MusicProvider shortcutsEnabled>
            <MusicPanel />
        </MusicProvider>,
    );
    const audio = view.container.querySelector('audio');
    if (!audio) throw new Error('Expected the shared audio element');
    let paused = true;
    vi.spyOn(audio, 'paused', 'get').mockImplementation(() => paused);
    const play = vi.spyOn(audio, 'play').mockImplementation(async () => {
        paused = false;
    });
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {
        paused = true;
    });
    await userEvent.click(screen.getByRole('button', { name: 'Local music' }));
    await userEvent.click(await screen.findByRole('button', { name: 'tracks' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Night Drive' }));
    expect(play).toHaveBeenCalledOnce();
    const search = <input aria-label="Search repositories" />;
    view.rerender(<MusicProvider shortcutsEnabled>{search}</MusicProvider>);
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(false);
    expect(pause).toHaveBeenCalledOnce();
    fireEvent.keyDown(document.body, { key: ' ', repeat: true });
    fireEvent.keyDown(document.body, { key: ' ', shiftKey: true });
    await userEvent.type(screen.getByRole('textbox'), 'a b');
    expect(screen.getByRole('textbox')).toHaveValue('a b');
    view.rerender(
        <MusicProvider shortcutsEnabled>
            <dialog open>Rename</dialog>
        </MusicProvider>,
    );
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true);
    view.rerender(<MusicProvider shortcutsEnabled={false}>{search}</MusicProvider>);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(play).toHaveBeenCalledOnce();
    view.rerender(<MusicProvider shortcutsEnabled>{search}</MusicProvider>);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(play).toHaveBeenCalledTimes(2);
});

it('uses Space for the selected soundscape when no local track is loaded', async () => {
    renderView(
        <MusicProvider shortcutsEnabled>
            <MusicPanel compact />
        </MusicProvider>,
    );
    await waitFor(() =>
        expect(screen.getByRole('slider', { name: 'Soundscape volume' })).toBeEnabled(),
    );
    await userEvent.keyboard('[Space]');
    await waitFor(() => expect(sound.start).toHaveBeenCalledOnce());
    await userEvent.keyboard('[Space]');
    expect(sound.stop).toHaveBeenCalledOnce();
});

it('restores the last played source on a fresh launch and ignores browsing', async () => {
    await setAppState('last-audio-source', 'music');
    const view = render(<MusicPanel compact />);
    await screen.findByRole('button', { name: 'Add folder' });
    await userEvent.click(screen.getByRole('button', { name: 'Noises' }));
    await userEvent.click(screen.getByRole('button', { name: 'Forest' }));
    expect(await getAppState('last-audio-source')).toBe('music');
    await userEvent.click(screen.getByRole('button', { name: 'Resume Forest' }));
    await waitFor(async () => expect(await getAppState('last-audio-source')).toBe('noises'));
    view.unmount();
    render(<MusicPanel compact />);
    expect(await screen.findByRole('button', { name: 'Forest', pressed: true })).toBeVisible();
});
