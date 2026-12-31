import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sortFolders, useMediaData } from '@/components/media/hooks/useMediaData';

// jsdom does not implement scrolling.
beforeEach(() => { vi.stubGlobal('scrollTo', vi.fn()); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const listing = (key: string, nextCursor: string | null = null, prefix = '') => Response.json({
  prefix,
  folders: [],
  files: [{ key, url: `/test-media/${key}`, type: 'image' }],
  nextCursor,
});

it('sorts dated folders by the date in their name and keeps undated ones after them', () => {
  const folders = ['2024-05-01春遊', '未整理', '2025-01-01跨年', '2024-12-31尾牙', '家庭照'].map(name => ({ key: name, name }));
  const names = (dir: 'asc' | 'desc', key: 'date' | 'name' | 'size' = 'date') => sortFolders(folders, key, dir).map(folder => folder.name);
  expect(names('desc').slice(0, 3)).toEqual(['2025-01-01跨年', '2024-12-31尾牙', '2024-05-01春遊']);
  expect(names('asc').slice(0, 3)).toEqual(['2024-05-01春遊', '2024-12-31尾牙', '2025-01-01跨年']);
  expect(names('asc').slice(3)).toEqual(names('desc').slice(3));
  expect(names('desc', 'name')).toEqual([...names('asc', 'name')].reverse());
  expect(names('asc', 'size')).toEqual(names('desc', 'size'));
});

describe('media listing reconciliation', () => {
  it('shows a visited parent at once with its search and scroll position, then refreshes it', async () => {
    const scrollTo = vi.mocked(window.scrollTo);
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setSearchQuery('first'));

    vi.stubGlobal('scrollY', 640);
    fetchMock.mockResolvedValueOnce(listing('trip/photo.jpg', null, 'trip'));
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files.map(file => file.key)).toEqual(['trip/photo.jpg']));
    expect(result.current.searchQuery).toBe('');
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);

    fetchMock.mockResolvedValueOnce(listing('newer.jpg'));
    act(() => result.current.setCurrentPrefix(''));
    expect(result.current.loading).toBe(false);
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg']);
    expect(result.current.searchQuery).toBe('first');
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
    await waitFor(() => expect(result.current.files.map(file => file.key)).toEqual(['newer.jpg']));
  });

  it('shows the error when a reconcile replaces an unfinished first load and fails', async () => {
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>(() => {})).mockRejectedValueOnce(new TypeError('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await act(() => result.current.loadMedia(undefined, { silent: true }));
    expect(result.current.loading).toBe(false);
    expect(result.current.loadError).toBeTruthy();
  });

  it('starts from a fresh listing once the remembered ones are forgotten', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg')).mockResolvedValueOnce(listing('trip/photo.jpg', null, 'trip'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files).toHaveLength(1));

    act(() => result.current.forgetListings());
    fetchMock.mockResolvedValueOnce(listing('first.jpg'));
    act(() => result.current.setCurrentPrefix(''));
    expect(result.current.loading).toBe(true);
    expect(result.current.files).toEqual([]);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it.each(['breadcrumb', 'browser back'] as const)('re-reads a forgotten parent on %s and still restores its search, filter and position', async (way) => {
    const scrollTo = vi.mocked(window.scrollTo);
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg')).mockResolvedValueOnce(listing('trip/photo.jpg', null, 'trip'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { result.current.setSearchQuery('first'); result.current.setFilter('image'); });
    vi.stubGlobal('scrollY', 640);
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files).toHaveLength(1));
    expect(result.current.searchQuery).toBe('');
    expect(result.current.filter).toBe('all');

    act(() => result.current.forgetListings());
    let finishReading!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finishReading = resolve; }));
    scrollTo.mockClear();
    if (way === 'breadcrumb') act(() => result.current.setCurrentPrefix(''));
    else act(() => { window.history.replaceState(null, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(result.current.loading).toBe(true);
    expect(result.current.files).toEqual([]);
    expect(scrollTo).not.toHaveBeenCalledWith(0, 640);

    await act(async () => { finishReading(listing('first.jpg')); });
    expect(result.current.loading).toBe(false);
    expect(result.current.searchQuery).toBe('first');
    expect(result.current.filter).toBe('image');
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
  });

  it('remembers where the parent was even when it is left again before it finishes loading', async () => {
    const scrollTo = vi.mocked(window.scrollTo);
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg')).mockImplementation(async () => listing('trip/photo.jpg', null, 'trip'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.stubGlobal('scrollY', 640);
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files).toHaveLength(1));

    act(() => result.current.forgetListings());
    vi.stubGlobal('scrollY', 0);
    fetchMock.mockImplementationOnce(() => new Promise<Response>(() => {}));
    act(() => result.current.setCurrentPrefix(''));
    expect(result.current.loading).toBe(true);
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    fetchMock.mockResolvedValueOnce(listing('first.jpg'));
    act(() => result.current.setCurrentPrefix(''));
    await waitFor(() => expect(result.current.files.map(file => file.key)).toEqual(['first.jpg']));
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
  });

  it('keeps the restored search when a forgotten parent only loads on the second try', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg')).mockResolvedValueOnce(listing('trip/photo.jpg', null, 'trip'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setSearchQuery('first'));
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files).toHaveLength(1));

    act(() => result.current.forgetListings());
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    act(() => result.current.setCurrentPrefix(''));
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    fetchMock.mockResolvedValueOnce(listing('first.jpg'));
    await act(async () => { await result.current.loadMedia(); });
    expect(result.current.files).toHaveLength(1);
    expect(result.current.searchQuery).toBe('first');
  });

  it('clears the restored search and filter when the parent turns out to be empty', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg')).mockResolvedValueOnce(listing('trip/photo.jpg', null, 'trip'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { result.current.setSearchQuery('first'); result.current.setFilter('image'); });
    act(() => result.current.setCurrentPrefix('trip'));
    await waitFor(() => expect(result.current.files).toHaveLength(1));

    act(() => result.current.forgetListings());
    fetchMock.mockResolvedValueOnce(Response.json({ prefix: '', folders: [], files: [], nextCursor: null }));
    act(() => result.current.setCurrentPrefix(''));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.searchQuery).toBe('');
    expect(result.current.filter).toBe('all');
  });

  it('loads every page before showing a folder, so the newest photo and later folders are there from the start', async () => {
    const photo = (key: string, lastModified: string) => ({ key, url: `/test-media/${key}`, type: 'image', lastModified });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ prefix: '', folders: [], files: [photo('old.jpg', '2024-01-01T00:00:00Z')], nextCursor: 'page-2' }))
      .mockResolvedValueOnce(Response.json({ prefix: '', folders: [{ key: '旅行', name: '旅行' }], files: [photo('new.jpg', '2026-01-01T00:00:00Z')], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.filteredFiles.map(file => file.key)).toEqual(['new.jpg', 'old.jpg']);
    expect(result.current.folders.map(folder => folder.key)).toEqual(['旅行']);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the pages already read when a later one fails and resumes from there on request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(listing('first.jpg', 'page-2'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg']);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loadError).toBeNull();
    expect(pushMessage).toHaveBeenLastCalledWith(expect.stringContaining('無法載入'), 'error');

    fetchMock.mockResolvedValueOnce(listing('second.jpg', 'page-3')).mockResolvedValueOnce(listing('third.jpg'));
    await act(async () => { await result.current.loadMore(); });
    await waitFor(() => expect(result.current.hasMore).toBe(false));
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg', 'second.jpg', 'third.jpg']);
  });

  it('keeps what it read and waits for the user when continuing fails again', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(listing('first.jpg', 'page-2'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    fetchMock.mockResolvedValueOnce(listing('second.jpg', 'page-3')).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg', 'second.jpg']);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loadingMore).toBe(false);

    act(() => result.current.setSearchQuery('first'));
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    fetchMock.mockResolvedValueOnce(listing('third.jpg'));
    await act(async () => { await result.current.loadMore(); });
    expect(new URL(fetchMock.mock.calls.at(-1)![0], 'http://album.test').searchParams.get('cursor')).toBe('page-3');
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg', 'second.jpg', 'third.jpg']);
    expect(result.current.hasMore).toBe(false);
  });

  it('stops instead of looping when the server repeats a cursor', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => listing('first.jpg', 'same'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.files).toHaveLength(1);
  });

  it.each(['http', 'network'] as const)('keeps the next page reachable after a failed %s background refresh', async (failure) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg', 'page-2')).mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.files.map(file => file.key)).toEqual(['first.jpg']));

    if (failure === 'http') fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    else fetchMock.mockRejectedValueOnce(new TypeError('simulated network failure'));
    await act(async () => { await result.current.loadMedia('', { silent: true }); });

    expect(result.current.hasMore).toBe(true);
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg']);
    fetchMock.mockResolvedValueOnce(listing('second.jpg'));
    await act(async () => { await result.current.loadMore(); });
    expect(new URL(fetchMock.mock.calls.at(-1)![0], 'http://album.test').searchParams.get('cursor')).toBe('page-2');
    expect(result.current.files.map(file => file.key)).toEqual(['first.jpg', 'second.jpg']);
    expect(result.current.hasMore).toBe(false);
  });

  it('releases foreground loading when a background refresh replaces its pending request', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg'));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    fetchMock.mockImplementationOnce((_input, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    })).mockResolvedValueOnce(listing('updated.jpg'));

    await act(async () => {
      const foregroundRefresh = result.current.loadMedia();
      await result.current.loadMedia('', { silent: true });
      await foregroundRefresh;
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.files.map(file => file.key)).toEqual(['updated.jpg']);
    expect(pushMessage).not.toHaveBeenCalled();
  });

  it('clears the previous folder cursor immediately when navigating to a different folder', async () => {
    let finishNavigation!: (response: Response) => void;
    const fetchMock = vi.fn().mockResolvedValueOnce(listing('first.jpg', 'old-page-2')).mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const pushMessage = vi.fn();
    const { result } = renderHook(() => useMediaData({ pushMessage }));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finishNavigation = resolve; }));

    act(() => result.current.setCurrentPrefix('trip'));
    expect(result.current.hasMore).toBe(false);
    expect(result.current.files).toEqual([]);
    await act(async () => { finishNavigation(listing('trip/photo.jpg', null, 'trip')); });
    expect(result.current.files.map(file => file.key)).toEqual(['trip/photo.jpg']);
  });
});
