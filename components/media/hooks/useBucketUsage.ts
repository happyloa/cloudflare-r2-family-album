import { useCallback, useEffect, useRef, useState } from 'react';

import type { AuthorizedFetch } from '../types';

type BucketUsageResponse = { totalBytes?: number };

/**
 * useBucketUsage Hook: 取得並快取 R2 貯體已使用容量
 * 抽離成共用 hook，讓工具列選檔上傳與拖曳上傳都能在上傳後同步刷新用量。
 */
export function useBucketUsage(enabled: boolean, authorizedFetch: AuthorizedFetch) {
  const [usageBytes, setUsageBytes] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestVersionRef = useRef(0);
  // 上傳前才登入時，上傳流程手上的 refresh 是登入前拿到的，所以執行當下才看有沒有登入。
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const refresh = useCallback(async () => {
    if (!enabledRef.current) return;
    const version = ++requestVersionRef.current;

    setLoading(true);
    try {
      setError('');
      const response = await authorizedFetch('/api/media/usage');
      if (!response.ok) throw new Error('Failed to fetch usage');
      const { totalBytes } = (await response.json()) as BucketUsageResponse;
      if (version !== requestVersionRef.current) return;
      if (typeof totalBytes !== 'number' || !Number.isFinite(totalBytes) || totalBytes < 0) throw new Error('Invalid usage response');
      setUsageBytes(totalBytes);
    } catch (err) {
      if (version !== requestVersionRef.current) return;
      console.error('Failed to load bucket usage', err);
      setUsageBytes(null);
      setError('無法取得目前容量，請稍後再試。');
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [authorizedFetch]);

  useEffect(() => {
    if (!enabled) {
      setUsageBytes(null);
      setError('');
      setLoading(false);
      return;
    }

    void refresh();
    return () => { requestVersionRef.current += 1; };
  }, [enabled, refresh]);

  return { usageBytes, loading, error, refresh };
}
