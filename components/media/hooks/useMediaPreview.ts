import { useCallback, useEffect, useRef, useState } from 'react';

import type { MediaFile } from '../types';

type PreviewState = {
  media: MediaFile | null;
  trigger: HTMLElement | null;
  /** 瀏覽器已經播過返回動畫（例如 iOS 從邊緣滑回），預覽就直接關閉。 */
  instant: boolean;
};
const CLOSED: PreviewState = { media: null, trigger: null, instant: false };
// 正常情況下返回會在幾十毫秒內完成；超過這段時間就不再等，避免永遠打不開預覽。
const BACK_TIMEOUT_MS = 600;

/** 標在 history.state 上，重新整理後才認得出哪一筆是預覽留下的。 */
export const PREVIEW_ENTRY_KEY = 'albumPreview';
const isPreviewEntry = () => Boolean(window.history.state?.[PREVIEW_ENTRY_KEY]);

function setScrollRestoration(mode: ScrollRestoration) {
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = mode;
}

/**
 * useMediaPreview Hook: 預覽的開關狀態
 * 開啟時以相同網址新增一筆瀏覽紀錄，手機的返回鍵才會關閉預覽，而不是離開資料夾或網站。
 * 換上一張／下一張不新增紀錄。
 */
export function useMediaPreview() {
  const [preview, setPreview] = useState<PreviewState>(CLOSED);
  const hasHistoryEntryRef = useRef(false);
  const leavingSinceRef = useRef(0);
  const queuedRef = useRef<{ media: MediaFile; trigger: HTMLElement | null } | null>(null);

  const isLeaving = () => leavingSinceRef.current > 0 && Date.now() - leavingSinceRef.current < BACK_TIMEOUT_MS;

  const openPreview = useCallback((media: MediaFile, trigger: HTMLElement | null) => {
    // 剛關閉的預覽還在退回前一筆紀錄；等它完成再開，否則這次返回會把新開的預覽關掉。
    if (isLeaving()) {
      queuedRef.current = { media, trigger };
      return;
    }
    if (!hasHistoryEntryRef.current) {
      // 看照片時底下的相簿會跟著捲到同一張，返回時不要讓瀏覽器再捲回開啟前的位置。
      setScrollRestoration('manual');
      window.history.pushState({ ...window.history.state, [PREVIEW_ENTRY_KEY]: true }, '', window.location.href);
      // 只有相簿那一筆需要手動；預覽這筆維持自動，開著照片重新整理後才回得到原本的位置。
      setScrollRestoration('auto');
      hasHistoryEntryRef.current = true;
    }
    setPreview({ media, trigger, instant: false });
  }, []);

  useEffect(() => {
    // 重新整理或按「前進」會停在預覽的紀錄上，但預覽沒有開著。退回前一筆，否則要多按一次返回。
    const leaveClosedPreviewEntry = () => {
      if (leavingSinceRef.current || !isPreviewEntry()) return;
      leavingSinceRef.current = Date.now();
      window.history.back();
    };
    // 返回或前進都關閉預覽，切換資料夾後不會停在上一個資料夾的媒體。
    const handlePopState = (event: PopStateEvent) => {
      const closedByBrowser = hasHistoryEntryRef.current;
      hasHistoryEntryRef.current = false;
      leavingSinceRef.current = 0;
      if (closedByBrowser) setPreview({ ...CLOSED, instant: Boolean((event as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) });
      else setPreview((previous) => (previous.media ? CLOSED : previous));
      leaveClosedPreviewEntry();
      if (leavingSinceRef.current) return;

      const queued = queuedRef.current;
      queuedRef.current = null;
      if (queued) {
        openPreview(queued.media, queued.trigger);
        return;
      }
      // 瀏覽器在 popstate 之後才還原捲動，隔兩個影格再恢復預設行為。
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!hasHistoryEntryRef.current) setScrollRestoration('auto');
      }));
    };
    leaveClosedPreviewEntry();
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [openPreview]);

  const closePreview = useCallback(() => {
    setPreview(CLOSED);
    if (!hasHistoryEntryRef.current) return;
    hasHistoryEntryRef.current = false;
    leavingSinceRef.current = Date.now();
    window.history.back();
  }, []);

  return { preview, openPreview, closePreview };
}
