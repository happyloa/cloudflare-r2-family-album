'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { getMediaName } from '@/lib/media-name';
import { FilmIcon, ImageIcon, PlayIcon } from './icons';
import { prefersReducedMotion } from './motion';
import { MediaFile } from './types';

// 這次造訪已經看過的圖片。返回資料夾或切換篩選時縮圖會重新掛載，看過的就不必再淡入一次。
const seenUrls = new Set<string>();

function formatDuration(seconds: number) {
  const total = Math.max(1, Math.round(seconds));
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const tail = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
}

function BrokenThumbnail({ type }: { type: MediaFile['type'] }) {
  const Icon = type === 'video' ? FilmIcon : ImageIcon;
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-surface-900 px-3 text-center text-xs leading-5 text-surface-400">
      <Icon className="size-6" />
      <p className="line-clamp-2">無法顯示縮圖，點一下查看檔案</p>
    </div>
  );
}

function VideoPreview({ src, alt, onReady, onFail, onDuration }: {
  src: string;
  alt: string;
  onReady: () => void;
  onFail: () => void;
  onDuration: (seconds: number) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [shouldLoad, setShouldLoad] = useState(false);
  const [wantsPlayback, setWantsPlayback] = useState(false);

  // 接近視窗才載入；捲離一段距離後釋放，一路往下捲時才不會每支影片都留著幾 MB 的緩衝。
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const near = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setShouldLoad(true);
    }, { rootMargin: '300px' });
    const far = new IntersectionObserver(entries => {
      if (entries[entries.length - 1]?.isIntersecting === false) { setShouldLoad(false); setWantsPlayback(false); }
    }, { rootMargin: '1500px' });
    near.observe(video);
    far.observe(video);
    return () => { near.disconnect(); far.disconnect(); };
  }, []);

  // 拿掉 src 之後要再呼叫 load()，瀏覽器才會真的丟掉已下載的資料。卸載時也走這裡。
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldLoad) return;
    return () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [shouldLoad]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldLoad || !wantsPlayback) return;
    let cancelled = false;
    void video.play().catch(() => {
      // Leaving a card can cancel play() before it resolves; that is not a format error.
      if (!cancelled) onFail();
    });
    return () => { cancelled = true; video.pause(); };
  }, [shouldLoad, wantsPlayback, onFail]);

  const startPreview = () => {
    if (prefersReducedMotion()) return;
    setShouldLoad(true);
    setWantsPlayback(true);
  };

  return (
    <video
      ref={videoRef}
      className="thumb-media"
      src={shouldLoad ? src : undefined}
      muted
      playsInline
      loop
      draggable={false}
      preload="metadata"
      aria-label={alt}
      tabIndex={-1}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') startPreview(); }}
      onPointerLeave={() => setWantsPlayback(false)}
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;
        if (!Number.isFinite(video.duration) || video.duration <= 0) return;
        onDuration(video.duration);
        // iOS 只讀中繼資料時不會畫出任何畫面，跳到開頭一點點才會解出一格當縮圖。
        if (video.paused && video.currentTime === 0) video.currentTime = Math.min(0.1, video.duration / 2);
      }}
      onLoadedData={onReady}
      onSeeked={onReady}
      onError={onFail}
    />
  );
}

/** 照片或影片的縮圖，填滿外層決定的框。 */
export function MediaThumbnail({ media, large = false, retry = 0, onImageLoad }: {
  media: MediaFile;
  /** 放大的那一格直接用原圖，480px 的縮圖放大會糊。 */
  large?: boolean;
  /** 數字改變時，重新嘗試載入先前失敗的縮圖。 */
  retry?: number;
  onImageLoad?: (image: HTMLImageElement) => void;
}) {
  const [readyUrl, setReadyUrl] = useState('');
  const [brokenThumb, setBrokenThumb] = useState('');
  const [failedUrl, setFailedUrl] = useState('');
  const [lastRetry, setLastRetry] = useState(retry);
  if (lastRetry !== retry) {
    setLastRetry(retry);
    setBrokenThumb('');
    setFailedUrl('');
  }
  const [duration, setDuration] = useState<number | null>(null);
  const thumb = !large && media.thumbnailUrl !== brokenThumb ? media.thumbnailUrl : undefined;
  const source = thumb || media.url;
  // 只在這張圖第一次出現時決定，載入完成後 seenUrls 變了也不會中途改變效果。
  const [seenOnMount] = useState(() => seenUrls.has(source));
  const isReady = readyUrl === media.url;
  const handleReady = useCallback(() => setReadyUrl(media.url), [media.url]);
  const handleFail = useCallback(() => setFailedUrl(media.url), [media.url]);

  if (failedUrl === media.url) return <BrokenThumbnail type={media.type} />;

  if (media.type === 'image') {
    const shown = isReady || seenOnMount;
    return (
      <img
        src={source}
        alt={getMediaName(media.key)}
        draggable={false}
        loading="lazy"
        decoding={seenOnMount ? 'sync' : 'async'}
        className="thumb-media"
        data-pending={shown ? undefined : ''}
        data-develop={isReady && !seenOnMount ? '' : undefined}
        onLoad={(event) => { seenUrls.add(source); handleReady(); onImageLoad?.(event.currentTarget); }}
        onError={() => { if (thumb) setBrokenThumb(thumb); else handleFail(); }}
      />
    );
  }

  return (
    <div className="relative h-full w-full">
      <VideoPreview key={media.url} src={media.url} alt={getMediaName(media.key)} onReady={handleReady} onFail={handleFail} onDuration={setDuration} />
      {/* 還沒解出畫面前是一張有播放圖示的底，不會是空白的灰格。 */}
      <div className={`pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-900 text-surface-500 transition-opacity duration-300 ${isReady ? 'opacity-0' : 'opacity-100'}`} aria-hidden>
        <PlayIcon className="size-8" />
      </div>
      <span className="pointer-events-none absolute right-2 bottom-2 z-[2] flex items-center gap-1 rounded-sm bg-black/70 py-0.5 pr-1.5 pl-1 text-xs leading-4 font-medium text-white tabular-nums">
        <PlayIcon className="size-3.5" />
        {duration ? formatDuration(duration) : '影片'}
      </span>
    </div>
  );
}
