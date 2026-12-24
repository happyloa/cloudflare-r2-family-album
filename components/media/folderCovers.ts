import { isHeic } from '@/lib/media-name';
import { getParentPath } from '@/lib/path';
import { fetchListingPage } from './listing';

export type FolderCover = { images: string[]; hasVideo: boolean };

const COVER_PAGE_SIZE = 12;
const MAX_CANDIDATES = 3;
const MAX_CONCURRENT = 4;

const covers = new Map<string, Promise<FolderCover>>();
const listeners = new Set<(prefix: string) => void>();
const waiting: (() => void)[] = [];
let running = 0;

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>(resolve => waiting.push(resolve));
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

async function readCover(prefix: string, depth = 0): Promise<FolderCover> {
  const listing = await fetchListingPage({ prefix, cursor: null, limit: COVER_PAGE_SIZE, controller: new AbortController() });
  const photos = listing.files.filter(file => file.type === 'image');
  // 沒有縮圖的 HEIC 多半顯示不出來，排到最後，名額先留給看得到的照片。
  const unlikely = photos.filter(file => !file.thumbnailUrl && isHeic(file.key));
  const images = [...photos.filter(file => !unlikely.includes(file)), ...unlikely].slice(0, MAX_CANDIDATES).map(file => file.thumbnailUrl ?? file.url);
  // 照片都放在子資料夾時，借第一個子資料夾的照片當封面，最多多讀一次清單。
  if (!images.length && depth === 0 && listing.folders[0]) return readCover(listing.folders[0].key, depth + 1);
  return { images, hasVideo: listing.files.some(file => file.type === 'video') };
}

/**
 * 資料夾封面取自公開清單的第一頁，每個資料夾在頁面開著時只讀一次。
 * 每次讀取都是一次 Worker 請求與 R2 列表，所以由呼叫端在卡片接近畫面時才要，並限制同時進行的數量。
 */
export function loadFolderCover(prefix: string): Promise<FolderCover> {
  const known = covers.get(prefix);
  if (known) return known;
  const request = withSlot(() => readCover(prefix));
  covers.set(prefix, request);
  // 失敗不快取，下次看到這張卡片時再試。
  request.catch(() => { if (covers.get(prefix) === request) covers.delete(prefix); });
  return request;
}

/** 內容變動後，重讀這些資料夾與上層的封面。根目錄沒有封面。 */
export function forgetFolderCovers(prefixes: string[]) {
  const affected = new Set<string>();
  for (const prefix of prefixes) {
    for (let path = prefix; path; path = getParentPath(path)) affected.add(path);
  }
  for (const prefix of affected) {
    if (covers.delete(prefix)) listeners.forEach(listener => listener(prefix));
  }
}

export function onFolderCoverForgotten(listener: (prefix: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
