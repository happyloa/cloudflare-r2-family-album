import { useCallback, useEffect, useRef, useState } from 'react';

import type { MediaFile } from '../types';

type PreviewState = { media: MediaFile | null; trigger: HTMLElement | null };
const CLOSED: PreviewState = { media: null, trigger: null };

/**
 * useMediaPreview Hook: 預覽的開關狀態
 * 開啟時以相同網址新增一筆瀏覽紀錄，手機的返回鍵才會關閉預覽，而不是離開資料夾或網站。
 * 換上一張／下一張不新增紀錄。
 */
export function useMediaPreview() {
  const [preview, setPreview] = useState<PreviewState>(CLOSED);
  const hasHistoryEntryRef = useRef(false);

  useEffect(() => {
    // 返回或前進都關閉預覽，切換資料夾後不會停在上一個資料夾的媒體。
    const handlePopState = () => {
      hasHistoryEntryRef.current = false;
      setPreview(CLOSED);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openPreview = useCallback((media: MediaFile, trigger: HTMLElement | null) => {
    if (!hasHistoryEntryRef.current) {
      window.history.pushState(window.history.state, '', window.location.href);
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
