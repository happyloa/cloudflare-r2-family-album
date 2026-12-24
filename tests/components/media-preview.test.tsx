import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PREVIEW_ENTRY_KEY, useMediaPreview } from '@/components/media/hooks/useMediaPreview';
import type { MediaFile } from '@/components/media/types';

const photo = { key: 'a.jpg', type: 'image' } as MediaFile;
let back: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  window.history.replaceState(null, '', '/?folder=A');
  back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const land = (state: unknown) => act(() => {
  window.history.replaceState(state, '', '/?folder=A');
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
});

it('steps off a preview entry left by a reload exactly once', () => {
  window.history.replaceState({ [PREVIEW_ENTRY_KEY]: true }, '');
  renderHook(() => useMediaPreview(), { wrapper: StrictMode });
  expect(back).toHaveBeenCalledTimes(1);
  land(null);
  expect(back).toHaveBeenCalledTimes(1);
});

it('leaves ordinary entries alone and steps off a preview entry reached by forward', () => {
  renderHook(() => useMediaPreview());
  land({ [PREVIEW_ENTRY_KEY]: false });
  expect(back).not.toHaveBeenCalled();
  land({ [PREVIEW_ENTRY_KEY]: true });
  expect(back).toHaveBeenCalledTimes(1);
  land(null);
  land({ [PREVIEW_ENTRY_KEY]: true });
  expect(back).toHaveBeenCalledTimes(2);
});

it('marks the entry it adds and keeps the state already there', () => {
  window.history.replaceState({ router: 1 }, '');
  const { result } = renderHook(() => useMediaPreview());
  act(() => result.current.openPreview(photo, null));
  expect(window.history.state).toEqual({ router: 1, [PREVIEW_ENTRY_KEY]: true });
  expect(back).not.toHaveBeenCalled();
  act(() => result.current.closePreview());
  expect(back).toHaveBeenCalledTimes(1);
  expect(result.current.preview.media).toBeNull();
});

it('waits for the closing preview to leave its entry before opening the next one', () => {
  const next = { key: 'b.jpg', type: 'image' } as MediaFile;
  const { result } = renderHook(() => useMediaPreview());
  act(() => result.current.openPreview(photo, null));
  act(() => result.current.closePreview());
  act(() => result.current.openPreview(next, null));
  expect(result.current.preview.media).toBeNull();
  land(null);
  expect(result.current.preview.media).toBe(next);
  expect(window.history.state).toEqual({ [PREVIEW_ENTRY_KEY]: true });
  expect(back).toHaveBeenCalledTimes(1);
});
