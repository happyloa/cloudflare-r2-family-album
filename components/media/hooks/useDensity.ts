import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'familyAlbum.compactGrid';

/** 縮圖疏密的偏好，記在這個瀏覽器。伺服器先以一般大小輸出，掛載後才套用記住的值。 */
export function useDensity() {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    try { setCompact(window.localStorage.getItem(STORAGE_KEY) === '1'); } catch { /* 無痕模式等情況不記住偏好 */ }
  }, []);

  const update = useCallback((next: boolean) => {
    setCompact(next);
    try { window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0'); } catch { /* 同上 */ }
  }, []);

  return [compact, update] as const;
}
