import { invoke } from '@tauri-apps/api/core';
import { getAppState, setAppState } from './settings';

export interface MusicFile {
    name: string;
    path: string;
}

export const MUSIC_FOLDERS_KEY = 'music_folders';
export const MUSIC_VOLUME_KEY = 'music_volume';

/** Default volume on first run — quieter than 1.0 so it doesn't startle. */
export const DEFAULT_MUSIC_VOLUME = 0.8;

// ---- Folder list (persisted) -----------------------------------------------

export async function getMusicFolders(): Promise<string[]> {
    const raw = await getAppState(MUSIC_FOLDERS_KEY);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((v): v is string => typeof v === 'string')
            : [];
    } catch {
        return [];
    }
}

async function writeMusicFolders(folders: string[]): Promise<void> {
    await setAppState(MUSIC_FOLDERS_KEY, JSON.stringify(folders));
}

export async function addMusicFolder(path: string): Promise<string[]> {
    const current = await getMusicFolders();
    if (current.includes(path)) return current;
    const next = [...current, path];
    await writeMusicFolders(next);
    return next;
}

export async function removeMusicFolder(path: string): Promise<string[]> {
    const current = await getMusicFolders();
    const next = current.filter((p) => p !== path);
    if (next.length === current.length) return current;
    await writeMusicFolders(next);
    return next;
}

// ---- Volume (persisted) ----------------------------------------------------

export async function getMusicVolume(): Promise<number> {
    const raw = await getAppState(MUSIC_VOLUME_KEY);
    const n = raw == null ? Number.NaN : Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_MUSIC_VOLUME;
    return Math.min(1, Math.max(0, n));
}

export async function setMusicVolume(volume: number): Promise<void> {
    const clamped = Math.min(1, Math.max(0, volume));
    await setAppState(MUSIC_VOLUME_KEY, String(clamped));
}

// ---- File listing (Rust-backed) --------------------------------------------

export async function listMusicFiles(folder: string): Promise<MusicFile[]> {
    return invoke('list_music_files', { folder });
}

// ---- Helpers ---------------------------------------------------------------

/** "Coding playlists" from "/library/Coding playlists" — for display. */
export function folderBasename(folderPath: string): string {
    const trimmed = folderPath.replace(/\/+$/, '');
    const idx = trimmed.lastIndexOf('/');
    return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/** "song" from "song.mp3" — used for the playback bar / MediaSession title. */
export function trackTitle(file: MusicFile): string {
    const dot = file.name.lastIndexOf('.');
    return dot > 0 ? file.name.slice(0, dot) : file.name;
}

/** Slice a folder's track list from the chosen track to the end. */
export function queueFromIndex(files: MusicFile[], startIndex: number): MusicFile[] {
    if (startIndex < 0 || startIndex >= files.length) return [];
    return files.slice(startIndex);
}
