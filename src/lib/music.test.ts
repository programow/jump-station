import { beforeEach, describe, expect, it, vi } from 'vitest';
const saved = vi.hoisted(() => new Map<string, string>());
vi.mock('./settings', () => ({
    getAppState: async (key: string) => saved.get(key) ?? null,
    setAppState: async (key: string, value: string) => {
        saved.set(key, value);
    },
}));

import {
    DEFAULT_MUSIC_VOLUME,
    addMusicFolder,
    folderBasename,
    getMusicFolders,
    getMusicVolume,
    queueFromIndex,
    removeMusicFolder,
    setMusicVolume,
    trackTitle,
} from './music';

beforeEach(() => saved.clear());

describe('music folder list', () => {
    it('starts empty', async () => {
        expect(await getMusicFolders()).toEqual([]);
    });

    it('adds a folder and persists it', async () => {
        const next = await addMusicFolder('/library/Coding');
        expect(next).toEqual(['/library/Coding']);
        expect(await getMusicFolders()).toEqual(['/library/Coding']);
    });

    it('does not duplicate folders', async () => {
        await addMusicFolder('/a');
        const next = await addMusicFolder('/a');
        expect(next).toEqual(['/a']);
    });

    it('preserves order when adding multiple folders', async () => {
        await addMusicFolder('/a');
        await addMusicFolder('/b');
        await addMusicFolder('/c');
        expect(await getMusicFolders()).toEqual(['/a', '/b', '/c']);
    });

    it('removes a folder', async () => {
        await addMusicFolder('/a');
        await addMusicFolder('/b');
        const next = await removeMusicFolder('/a');
        expect(next).toEqual(['/b']);
    });

    it('returns an empty array when the stored value is corrupt', async () => {
        saved.set('music_folders', 'not json');
        expect(await getMusicFolders()).toEqual([]);
    });
});

describe('music volume', () => {
    it('returns the default when unset', async () => {
        expect(await getMusicVolume()).toBe(DEFAULT_MUSIC_VOLUME);
    });

    it('persists and clamps to [0, 1]', async () => {
        await setMusicVolume(0.5);
        expect(await getMusicVolume()).toBe(0.5);
        await setMusicVolume(2);
        expect(await getMusicVolume()).toBe(1);
        await setMusicVolume(-1);
        expect(await getMusicVolume()).toBe(0);
    });
});

describe('display helpers', () => {
    it('folderBasename strips the parent dirs and trailing slash', () => {
        expect(folderBasename('/library/Coding')).toBe('Coding');
        expect(folderBasename('/library/Coding/')).toBe('Coding');
        expect(folderBasename('Brazilian')).toBe('Brazilian');
    });

    it('trackTitle drops the extension', () => {
        expect(trackTitle({ name: 'song.mp3', path: '/x' })).toBe('song');
        expect(trackTitle({ name: 'artist - title.M4A', path: '/x' })).toBe('artist - title');
        expect(trackTitle({ name: 'no-extension', path: '/x' })).toBe('no-extension');
    });
});

describe('queueFromIndex', () => {
    const f = (n: string) => ({ name: n, path: `/m/${n}` });
    const files = [f('a.mp3'), f('b.mp3'), f('c.mp3')];

    it('returns the tail from the chosen index', () => {
        expect(queueFromIndex(files, 1)).toEqual([f('b.mp3'), f('c.mp3')]);
        expect(queueFromIndex(files, 2)).toEqual([f('c.mp3')]);
        expect(queueFromIndex(files, 0)).toEqual(files);
    });

    it('returns empty for out-of-range indexes', () => {
        expect(queueFromIndex(files, -1)).toEqual([]);
        expect(queueFromIndex(files, 99)).toEqual([]);
    });
});
