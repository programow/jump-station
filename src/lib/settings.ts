import { emit } from '@tauri-apps/api/event';

// The overlay is one persistent webview. Secrets belong in the native credential store.
const prefix = 'jump-station:preferences:';
export async function getAppState(key: string): Promise<string | null> {
    return localStorage.getItem(prefix + key);
}
export async function setAppState(key: string, value: string): Promise<void> {
    localStorage.setItem(prefix + key, value);
}
export const DEFAULT_LIST_REFRESH_MINUTES = 10;
export const LIST_REFRESH_CHANGED_EVENT = 'jump-station:list-refresh-changed';
export async function getListRefreshMinutes() {
    const minutes = Number(await getAppState('list-refresh-minutes'));
    return Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= 1440
        ? minutes
        : DEFAULT_LIST_REFRESH_MINUTES;
}
export async function setListRefreshMinutes(minutes: number) {
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw new Error('Choose a refresh interval between 1 and 1440 minutes.');
    }
    await setAppState('list-refresh-minutes', String(minutes));
    await emit(LIST_REFRESH_CHANGED_EVENT, minutes);
}
