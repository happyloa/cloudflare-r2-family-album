import { useCallback, useEffect, useRef, useState } from 'react';

import type { MediaFile } from '../types';

type PreviewState = { media: MediaFile | null; trigger: HTMLElement | null };
const CLOSED: PreviewState = { media: null, trigger: null };

/** 標在 history.state 上，重新整理後才認得出哪一筆是預覽留下的。 */
export const PREVIEW_ENTRY_KEY = 'albumPreview';
const isPreviewEntry = () => Boolean(window.history.state?.[PREVIEW_ENTRY_KEY]);

/**
 * useMediaPreview Hook: 預覽的開關狀態
 * 開啟時以相同網址新增一筆瀏覽紀錄，手機的返回鍵才會關閉預覽，而不是離開資料夾或網站。
 * 換上一張／下一張不新增紀錄。
 */
export function useMediaPreview() {
  const [preview, setPreview] = useState<PreviewState>(CLOSED);
  const hasHistoryEntryRef = useRef(false);
  const leavingEntryRef = useRef(false);

  useEffect(() => {
    // 重新整理或按「前進」會停在預覽的紀錄上，但預覽沒有開著。退回前一筆，否則要多按一次返回。
    const leaveClosedPreviewEntry = () => {
      if (leavingEntryRef.current || !isPreviewEntry()) return;
      leavingEntryRef.current = true;
      window.history.back();
    };
    // 返回或前進都關閉預覽，切換資料夾後不會停在上一個資料夾的媒體。
    const handlePopState = () => {
      hasHistoryEntryRef.current = false;
      leavingEntryRef.current = false;
      setPreview(CLOSED);
      leaveClosedPreviewEntry();
    };
    leaveClosedPreviewEntry();
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openPreview = useCallback((media: MediaFile, trigger: HTMLElement | null) => {
    if (!hasHistoryEntryRef.current) {
      window.history.pushState({ ...window.history.state, [PREVIEW_ENTRY_KEY]: true }, '', window.location.href);
      hasHistoryEntryRef.current = true;
    }
    setPreview({ media, trigger });
  }, []);

  const closePreview = useCallback(() => {
    setPreview(CLOSED);
    if (!hasHistoryEntryRef.current) return;
    hasHistoryEntryRef.current = false;
    window.history.back();
  }, []);

  const showInPreview = useCallback((media: MediaFile) => {
    setPreview((previous) => (previous.media ? { ...previous, media } : previous));
  }, []);

  return { preview, openPreview, closePreview, showInPreview };
}
