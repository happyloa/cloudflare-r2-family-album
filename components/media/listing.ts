import type { MediaResponse } from './types';

const PAGE_TIMEOUT_MS = 10000;

export class ListingHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Listing failed with status ${status}`);
  }
}

/** 讀取一頁清單。逾時以頁計算，項目多的資料夾不會因為總時間較長而失敗。 */
export async function fetchListingPage({ prefix, cursor, limit, controller }: {
  prefix: string;
  cursor: string | null;
  limit: number;
  controller: AbortController;
}): Promise<MediaResponse> {
  const params = new URLSearchParams({ prefix, limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  const timeoutId = window.setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/media?${params.toString()}`, { signal: controller.signal });
    if (!response.ok) throw new ListingHttpError(response.status);
    const data = (await response.json()) as MediaResponse;
    if (cursor && data.nextCursor === cursor) throw new Error('Repeated listing cursor');
    return data;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/** 接上下一頁。分頁之間可能重複列出同一個項目，留先讀到的那一筆。 */
export function mergeItemsByKey<T extends { key: string }>(current: T[], incoming: T[]) {
  const seen = new Set(current.map((item) => item.key));
  return [...current, ...incoming.filter((item) => !seen.has(item.key))];
}
