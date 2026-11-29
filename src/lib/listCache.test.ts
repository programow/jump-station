import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invalidateCachedList, readCachedList, useCachedList } from './listCache';
import { getListRefreshMinutes } from './settings';

const events = vi.hoisted(() => ({
    interval: undefined as undefined | ((event: { payload: number }) => void),
}));
vi.mock('@tauri-apps/api/event', () => ({
    listen: vi.fn(async (_name, listener) => {
        events.interval = listener;
        return () => {
            events.interval = undefined;
        };
    }),
}));
vi.mock('./settings', () => ({
    DEFAULT_LIST_REFRESH_MINUTES: 10,
    LIST_REFRESH_CHANGED_EVENT: 'interval',
    getListRefreshMinutes: vi.fn(async () => 10),
}));

beforeEach(() => {
    localStorage.clear();
    vi.mocked(getListRefreshMinutes).mockResolvedValue(10);
});
afterEach(() => vi.useRealTimers());

it('shares in-flight reads and cached data on remount; manual refresh bypasses freshness', async () => {
    let finish!: (items: string[]) => void;
    const load = vi
        .fn()
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        )
        .mockResolvedValue(['new']);
    const first = renderHook(() => useCachedList<string[]>('prs:test', load));
    const second = renderHook(() => useCachedList<string[]>('prs:test', load));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await act(async () => finish(['cached']));
    expect(second.result.current.data).toEqual(['cached']);
    first.unmount();
    second.unmount();
    const reopened = renderHook(() => useCachedList<string[]>('prs:test', load));
    expect(reopened.result.current.data).toEqual(['cached']);
    await act(async () => reopened.result.current.refresh());
    expect(load).toHaveBeenCalledTimes(2);
    expect(reopened.result.current.data).toEqual(['new']);
    reopened.unmount();
});

it('reschedules expiry when settings change and keeps the last good result after an error', async () => {
    vi.useFakeTimers();
    const load = vi
        .fn()
        .mockResolvedValueOnce(['old'])
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(['new']);
    const view = renderHook(() => useCachedList('agenda:test', load));
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
    });
    expect(view.result.current.data).toEqual(['old']);
    await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => {
        events.interval?.({ payload: 3 });
        await vi.advanceTimersByTimeAsync(60_001);
    });
    expect(view.result.current.error).toBe('offline');
    expect(view.result.current.data).toEqual(['old']);
    await act(async () => view.result.current.refresh());
    expect(view.result.current.data).toEqual(['new']);
    view.unmount();
});

it('prevents an invalidated in-flight fetch from putting a disconnected account back into cache', async () => {
    let release!: (value: string) => void;
    const load = vi.fn(
        () =>
            new Promise<string>((resolve) => {
                release = resolve;
            }),
    );
    const first = readCachedList('account:removed', load);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    invalidateCachedList('account:removed');
    release('stale');
    await expect(first).rejects.toThrow();
    await expect(readCachedList('account:removed', async () => 'relinked')).resolves.toBe(
        'relinked',
    );
});
