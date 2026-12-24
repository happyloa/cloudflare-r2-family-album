'use client';

import { type CSSProperties, type MouseEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { getMediaName } from '@/lib/media-name';
import { Spinner } from './Dialog';
import { useFocusTrap } from './hooks/useFocusTrap';
import { useLightboxGestures } from './hooks/useLightboxGestures';
import { usePresence } from './hooks/usePresence';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon, ExternalIcon, FilmIcon, ShareIcon, ZoomInIcon, ZoomOutIcon } from './icons';
import { EASE_OUT, prefersReducedMotion, sampleImage } from './motion';
import { MediaFile } from './types';

type PreviewProps = {
  media: MediaFile | null;
  allFiles?: MediaFile[];
  onClose: () => void;
  triggerElement?: HTMLElement | null;
  /** 不播關閉動畫，直接消失。 */
  instantClose?: boolean;
  zIndex?: number;
};

/** 相簿裡對應這個媒體的縮圖按鈕；開關時從這裡放大、收回，焦點也回到這裡。 */
const findTile = (key: string) => document.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(key)}"]`);

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const isOnScreen = (box: DOMRect) => box.width > 0 && box.bottom > 56 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth;

export function MediaPreviewModal({ media, allFiles = [], instantClose = false, ...props }: PreviewProps) {
  const { shown, closing, round } = usePresence(media, instantClose ? 0 : 250);
  if (!shown) return null;
  return createPortal(<Lightbox key={`${round}:${shown.key}`} initial={shown} files={allFiles} closing={closing} instantClose={instantClose} {...props} />, document.body);
}

/** 縮圖方框與預覽圖片之間的變形：等比縮放再裁切，過程中照片不會被壓扁。 */
function tileTransform(image: HTMLElement, tile: DOMRect, radius: number) {
  const applied = image.style.transform;
  image.style.transform = 'none';
  const box = image.getBoundingClientRect();
  image.style.transform = applied;
  const scale = Math.max(tile.width / box.width, tile.height / box.height);
  const insetX = Math.max(0, (box.width - tile.width / scale) / 2);
  const insetY = Math.max(0, (box.height - tile.height / scale) / 2);
  const x = tile.left + tile.width / 2 - (box.left + box.width / 2);
  const y = tile.top + tile.height / 2 - (box.top + box.height / 2);
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${insetY}px ${insetX}px round ${radius / scale}px)`
  };
}

const NO_CLIP = 'inset(0px 0px round 0px)';

function Slide({ file, offset, placeholder, initialRatio, zoomed, onFailedChange }: {
  file: MediaFile;
  offset: -1 | 0 | 1;
  placeholder?: string | null;
  initialRatio?: number;
  zoomed: boolean;
  /** 回報目前這張是否載入失敗。 */
  onFailedChange: (failed: boolean) => void;
}) {
  const isCurrent = offset === 0;
  const name = getMediaName(file.key);
  const [ratio, setRatio] = useState(initialRatio ?? 0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = !loaded && !(file.type === 'image' && placeholder);
  useEffect(() => { if (isCurrent) onFailedChange(failed); }, [isCurrent, failed, onFailedChange]);

  return (
    <div
      className="lightbox-slide"
      style={{ '--offset': offset } as CSSProperties}
      data-current={isCurrent || undefined}
      data-zoomable={(isCurrent && file.type === 'image' && !failed) || undefined}
      data-zoomed={(isCurrent && zoomed) || undefined}
      inert={!isCurrent}
      aria-hidden={!isCurrent || undefined}
    >
      <div className="lightbox-fit">
        {failed ? (
          // 前後張先載入時也可能失敗，換到那一張才提示。
          isCurrent ? (
            <div role="alert" className="flex max-w-xs flex-col items-center gap-4 px-6 text-center text-sm leading-6 text-surface-300">
              <p>無法載入預覽。可在新分頁開啟，或下載後查看。</p>
              <button type="button" className="btn btn-quiet" onClick={() => { setFailed(false); setLoaded(false); }}>重新載入</button>
            </div>
          ) : null
        ) : file.type === 'image' ? (
          <img
            src={file.url}
            alt={isCurrent ? name : ''}
            draggable={false}
            decoding="async"
            className="lightbox-media"
            data-ratio={ratio ? '' : undefined}
            data-pending={pending ? '' : undefined}
            style={{ ...(ratio ? { '--ratio': ratio } : {}), ...(placeholder && !loaded ? { backgroundImage: `url(${placeholder})` } : {}) } as CSSProperties}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalWidth && image.naturalHeight) setRatio(image.naturalWidth / image.naturalHeight);
              // 解碼完才撤掉墊底的縮圖，中間不會閃一下黑。
              const show = () => setLoaded(true);
              if (typeof image.decode === 'function') image.decode().then(show, show); else show();
            }}
            onError={() => setFailed(true)}
          />
        ) : isCurrent ? (
          <video
            className="lightbox-media"
            data-pending={pending ? '' : undefined}
            src={file.url}
            controls
            autoPlay
            draggable={false}
            preload="metadata"
            playsInline
            // 省流量或禁止自動播放時只會載入中繼資料，也要顯示控制列才能按播放。
            onLoadedMetadata={() => setLoaded(true)}
            onCanPlay={() => setLoaded(true)}
            onLoadedData={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        ) : (
          <FilmIcon className="size-14 text-surface-600" />
        )}
      </div>
      {isCurrent && pending && !failed ? <div className="lightbox-loading text-surface-300"><Spinner className="size-9" /></div> : null}
    </div>
  );
}

/** 手機的下載會存進「檔案」而不是照片；能用系統分享時改走分享，才有「儲存影像」可選。 */
function SaveAction({ file, name }: { file: MediaFile; name: string }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [busy, setBusy] = useState(false);
  const [canShare] = useState(() => typeof navigator.canShare === 'function'
    && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches);
  // 影片太大，下載完時瀏覽器已不允許再開分享選單。
  const share = canShare && file.type === 'image';

  const handleShare = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(file.url);
      if (!response.ok) throw new Error(`Media request failed: ${response.status}`);
      const blob = await response.blob();
      const files = [new File([blob], name, { type: blob.type })];
      if (!navigator.canShare({ files })) throw new Error('File sharing is unavailable');
      await navigator.share({ files });
    } catch (error) {
      // 使用者自己關掉分享選單不是失敗。
      if (!(error instanceof DOMException && error.name === 'AbortError')) linkRef.current?.click();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {share ? (
        <button type="button" className="icon-btn" aria-label="儲存或分享" title="儲存或分享" aria-busy={busy} onClick={() => void handleShare()}>
          {busy ? <Spinner /> : <ShareIcon />}
        </button>
      ) : null}
      <a ref={linkRef} href={file.url} download={name} hidden={share} className="icon-btn" aria-label="下載" title="下載"><DownloadIcon /></a>
    </>
  );
}

function Lightbox({ initial, files, closing, instantClose, onClose, triggerElement, zIndex = 50 }: Omit<PreviewProps, 'media' | 'allFiles'> & {
  initial: MediaFile;
  files: MediaFile[];
  closing: boolean;
}) {
  const [current, setCurrent] = useState(initial);
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const titleId = useId();
  const descriptionId = useId();

  // 開啟當下先拿縮圖已解碼的畫面墊著，原圖還在下載時就能放大，不必看轉圈。
  const [opening] = useState(() => {
    const thumb = findTile(initial.key)?.querySelector('img');
    if (!thumb?.complete || !thumb.naturalWidth) return null;
    return { placeholder: sampleImage(thumb, 800), ratio: thumb.naturalWidth / thumb.naturalHeight };
  });

  const dialogRef = useFocusTrap<HTMLDivElement>(!closing, {
    onEscape: () => { if (zoomed) gestures.resetZoom(); else onClose(); },
    initialFocus: closeButtonRef,
    returnFocus: () => findTile(currentRef.current.key) ?? triggerElement ?? null
  });

  const index = useMemo(() => files.findIndex((file) => file.key === current.key), [files, current.key]);
  const previous = index > 0 ? files[index - 1] : undefined;
  const next = index >= 0 ? files[index + 1] : undefined;

  // 先換張、再讓軌道從原本的位置滑過來，連按時不必等上一段動畫。
  const slideFromRef = useRef<number | null>(null);
  const go = (direction: 1 | -1, from = 0) => {
    const target = direction === 1 ? next : previous;
    if (!target || closing) return;
    slideFromRef.current = direction * ((stageRef.current?.clientWidth ?? 0) + 24) + from;
    setCurrent(target);
  };

  const gestures = useLightboxGestures({
    active: !closing,
    mediaKey: current.key,
    stageRef,
    trackRef,
    backdropRef,
    handlers: {
      canGo: (direction) => Boolean(direction === 1 ? next : previous),
      onGo: go,
      onDismiss: onClose,
      onZoomChange: setZoomed
    }
  });

  useLayoutEffect(() => {
    const from = slideFromRef.current;
    slideFromRef.current = null;
    if (from === null) return;
    // 底下的相簿跟著捲到這一張：關閉時接得回來，那張縮圖也先載入。
    const tile = findTile(current.key);
    if (tile) {
      const box = tile.getBoundingClientRect();
      if (box.bottom <= 56 || box.top >= window.innerHeight) tile.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    if (prefersReducedMotion()) return;
    trackRef.current?.getAnimations().forEach((animation) => animation.cancel());
    trackRef.current?.animate([{ transform: `translateX(${from}px)` }, { transform: 'none' }], { duration: 340, easing: EASE_OUT });
  }, [current.key]);

  const currentMedia = () => stageRef.current?.querySelector<HTMLElement>('.lightbox-slide[data-current] .lightbox-media') ?? null;

  // 從縮圖放大打開。
  useLayoutEffect(() => {
    const image = currentMedia();
    const tile = findTile(initial.key);
    if (!opening || !image || !tile || initial.type !== 'image' || prefersReducedMotion()) return;
    const box = tile.getBoundingClientRect();
    if (!isOnScreen(box)) return;
    const from = tileTransform(image, box, Number.parseFloat(getComputedStyle(tile).borderTopLeftRadius) || 0);
    tile.style.opacity = '0';
    const animation = image.animate([from, { transform: 'none', clipPath: NO_CLIP }], { duration: 380, easing: EASE_OUT });
    const reveal = () => { tile.style.opacity = ''; };
    animation.onfinish = reveal;
    animation.oncancel = reveal;
    return reveal;
  }, []);

  // 關閉時收回目前這張的縮圖；影片、失敗或縮圖不在畫面上時改為淡出。
  useLayoutEffect(() => {
    if (!closing || instantClose || prefersReducedMotion()) return;
    const element = currentMedia();
    if (!element) return;
    const tile = findTile(currentRef.current.key);
    const box = tile?.getBoundingClientRect();
    const from = getComputedStyle(element).transform;
    const timing = { duration: 250, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', fill: 'forwards' as const };
    if (!tile || !box || !isOnScreen(box) || !(element instanceof HTMLImageElement) || !element.hasAttribute('data-ratio')) {
      element.animate([{ opacity: 1 }, { opacity: 0, transform: `${from === 'none' ? '' : from} scale(0.96)`.trim() }], timing);
      return;
    }
    const to = tileTransform(element, box, Number.parseFloat(getComputedStyle(tile).borderTopLeftRadius) || 0);
    tile.style.opacity = '0';
    element.animate([{ transform: from, clipPath: NO_CLIP }, to], timing);
    return () => { tile.style.opacity = ''; };
  }, [closing, instantClose]);

  const keysRef = useRef({ go, gestures });
  keysRef.current = { go, gestures };
  useEffect(() => { if (failed) keysRef.current.gestures.resetZoom(); }, [failed]);
  useEffect(() => {
    if (closing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      // 影片自己會用方向鍵。點過圖片或「下一個」按鈕卸載後焦點會落到 body，方向鍵仍要能換張。
      if (target instanceof HTMLElement && target.closest('input, textarea, select, video, [contenteditable="true"]')) return;
      const focusIsFree = target === document.body || target === document.documentElement;
      if (!focusIsFree && !dialogRef.current?.contains(target as Node)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const { go: move, gestures: view } = keysRef.current;
      const pan = 120;
      const pans: Record<string, [number, number]> = { ArrowLeft: [pan, 0], ArrowRight: [-pan, 0], ArrowUp: [0, pan], ArrowDown: [0, -pan] };
      const step = pans[event.key];
      if (step && event.shiftKey) view.panBy(...step);
      else if (event.key === 'ArrowLeft') move(-1);
      else if (event.key === 'ArrowRight') move(1);
      else if (event.key === '+' || event.key === '=') view.zoomBy(1.5);
      else if (event.key === '-') view.zoomBy(1 / 1.5);
      else if (event.key === '0') view.resetZoom();
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [closing, dialogRef]);

  const name = getMediaName(current.key);
  const uploaded = current.lastModified ? new Date(current.lastModified) : null;
  const details = [
    uploaded && !Number.isNaN(uploaded.getTime()) ? `上傳於 ${uploaded.getFullYear()}/${uploaded.getMonth() + 1}/${uploaded.getDate()}` : '',
    current.size ? formatSize(current.size) : ''
  ].filter(Boolean).join(' · ');
  const slides = ([[previous, -1], [current, 0], [next, 1]] as const).filter((slide): slide is readonly [MediaFile, -1 | 0 | 1] => Boolean(slide[0]));

  const handleStageClick = (event: MouseEvent<HTMLElement>) => {
    // detail > 1 是連點的第二下：連點縮圖打開預覽時，這一下會落在剛出現的預覽上。
    if (gestures.consumeDrag() || event.detail > 1 || (event.target as HTMLElement).closest('.lightbox-media, button, a, [role="alert"]')) return;
    onClose();
  };

  return (
    <div
      ref={dialogRef}
      className="lightbox"
      style={{ zIndex }}
      data-closing={closing || undefined}
      inert={closing}
      role={closing ? undefined : 'dialog'}
      aria-modal={closing ? undefined : true}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <div ref={backdropRef} className="lightbox-backdrop" />
      <div ref={stageRef} role="presentation" className="lightbox-stage" onClick={handleStageClick}>
        <div ref={trackRef} className="lightbox-track">
          {slides.map(([file, offset]) => (
            <Slide
              key={file.key}
              file={file}
              offset={offset}
              zoomed={zoomed}
              onFailedChange={setFailed}
              placeholder={file.key === initial.key ? opening?.placeholder : undefined}
              initialRatio={file.key === initial.key ? opening?.ratio : undefined}
            />
          ))}
        </div>
      </div>

      <header className="lightbox-bar">
        <div className="mr-auto min-w-0 sm:max-w-[38%]">
          <p id={titleId} title={name} className="truncate text-sm leading-6 font-medium text-surface-50">{name}</p>
          <p className="truncate text-xs leading-4 text-surface-300 tabular-nums">{details}</p>
          <p id={descriptionId} className="sr-only">
            {current.type === 'image' ? '圖片' : '影片'}預覽。{files.length > 1 ? '左右方向鍵換張。' : ''}
          </p>
        </div>
        {current.type === 'image' && !failed ? (
          <button type="button" className="icon-btn hidden sm:inline-flex" aria-label={zoomed ? '縮小' : '放大'} title={zoomed ? '縮小' : '放大'} onClick={gestures.toggleZoom}>
            {zoomed ? <ZoomOutIcon /> : <ZoomInIcon />}
          </button>
        ) : null}
        <SaveAction key={current.key} file={current} name={name} />
        <a className="icon-btn" href={current.url} target="_blank" rel="noreferrer" aria-label="在新分頁開啟" title="在新分頁開啟"><ExternalIcon /></a>
        <button ref={closeButtonRef} type="button" className="icon-btn" aria-label="關閉" title="關閉" onClick={onClose}><CloseIcon className="size-6" /></button>
      </header>

      {index >= 0 && files.length > 1 ? (
        <>
          <span className="lightbox-counter">{index + 1} / {files.length}</span>
          <span className="sr-only" aria-live="polite">第 {index + 1} 個，共 {files.length} 個</span>
        </>
      ) : null}
      {/* 到了頭尾仍留著箭頭的位置，快速連按時多出來的那一下才不會點到背景而關閉預覽。 */}
      {previous ? <button type="button" className="lightbox-arrow lightbox-prev" aria-label="上一個" onClick={() => go(-1)}><ChevronLeftIcon className="size-6" /></button> : <span className="lightbox-arrow lightbox-prev" data-end aria-hidden />}
      {next ? <button type="button" className="lightbox-arrow lightbox-next" aria-label="下一個" onClick={() => go(1)}><ChevronRightIcon className="size-6" /></button> : <span className="lightbox-arrow lightbox-next" data-end aria-hidden />}
    </div>
  );
}
