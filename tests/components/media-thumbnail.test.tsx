import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MediaThumbnail } from '@/components/media/MediaThumbnail';

// 兩個觀察器：near（300px）決定載入，far（1500px）決定釋放。
const observers = new Map<string, (visible: boolean) => void>();
const intersect = (visible: boolean) => observers.get('300px')!(visible);
const leaveFar = () => observers.get('1500px')!(false);
beforeEach(() => {
  observers.clear();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      observers.set(options?.rootMargin ?? '', visible => callback([{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const renderVideo = () => {
  render(<MediaThumbnail media={{ key: 'clip.webm', url: '/clip.webm', type: 'video' }} />);
  return screen.getByLabelText('clip.webm');
};

it('keeps the loading overlays from covering the video so hover playback can start', () => {
  const video = renderVideo();
  const overlays = [...video.parentElement!.querySelectorAll('div.absolute.inset-0')];
  expect(overlays.length).toBeGreaterThan(0);
  for (const overlay of overlays) expect(overlay.className).toContain('pointer-events-none');
});

it('does not request an offscreen video until it approaches the viewport', () => {
  const video = renderVideo();
  expect(video.getAttribute('src')).toBeNull();
  act(() => intersect(false));
  expect(video.getAttribute('src')).toBeNull();
  act(() => intersect(true));
  expect(video.getAttribute('src')).toBe('/clip.webm');
});

it('releases a video that has scrolled far away and loads it again on return', () => {
  const video = renderVideo();
  act(() => intersect(true));
  vi.mocked(HTMLMediaElement.prototype.load).mockClear();
  act(() => leaveFar());
  expect(video.getAttribute('src')).toBeNull();
  expect(HTMLMediaElement.prototype.load).toHaveBeenCalledOnce();
  act(() => intersect(true));
  expect(video.getAttribute('src')).toBe('/clip.webm');
});

it('does not treat cancelled hover playback as a broken video', async () => {
  let rejectPlayback!: (reason: unknown) => void;
  vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(() => new Promise<void>((_resolve, reject) => { rejectPlayback = reject; }));
  const video = renderVideo();
  fireEvent.pointerEnter(video);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
  fireEvent.pointerLeave(video);
  await act(async () => { rejectPlayback(new DOMException('Playback cancelled', 'AbortError')); });
  expect(screen.getByLabelText('clip.webm')).toBe(video);
  expect(screen.queryByText('無法顯示縮圖，點擊查看檔案')).toBeNull();
});
