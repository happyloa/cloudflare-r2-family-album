import { hasPeriodOnlyPathSegment, normalizePath } from './path';

export const TRASH_PREFIX = '.family-album-trash/';
export const THUMB_PREFIX = '.family-album-thumbs/';
export const DAY_MS = 86_400_000;

/** 垃圾桶與縮圖的保留路徑，一般相簿操作不能碰。 */
export function isReservedPath(key: string) {
  const normalized = normalizePath(key);
  return [TRASH_PREFIX, THUMB_PREFIX].some(prefix => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix));
}

// 目的地任何一層用到保留名稱都不行：之後搬到根目錄就會變成真正的保留路徑。
export function hasReservedSegment(key: string) {
  return normalizePath(key).split('/').some(part => isReservedPath(part));
}

export function getTrashRetentionDays(value = process.env.TRASH_RETENTION_DAYS) {
  if (value === undefined || value === '') return 15;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 365) {
    throw new Error('TRASH_RETENTION_DAYS 必須是 1 到 365 的整數');
  }
  return Number(value);
}

export function parseTrashKey(key: string) {
  const match = /^\.family-album-trash\/(\d{13})\/(\d{13})-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/(.+)$/.exec(key);
  if (!match) return null;
  const expiresAt = Number(match[1]);
  const trashedAt = Number(match[2]);
  const originalKey = match[3];
  if (expiresAt <= trashedAt || expiresAt - trashedAt > 365 * DAY_MS ||
      originalKey.endsWith('/') || originalKey.startsWith('/') || originalKey.includes('//') ||
      /[\u0000-\u001f]/.test(originalKey) || hasPeriodOnlyPathSegment(originalKey) || isReservedPath(originalKey)) return null;
  return { originalKey, trashedAt, expiresAt };
}
