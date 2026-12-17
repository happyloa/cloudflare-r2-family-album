import { recordBytes } from '../album-context';
import {
  type MediaFile, R2ActionError,
  copyObjectWithinBucket, deleteObjects, encodeKeyForUrl, inferType,
  getBucket, thumbnailKey, listPage, listPageForClient, objectExists, prefixHasObjects,
} from './core';
import { hasPeriodOnlyPathSegment, getDepth, normalizePath } from '../path';
import { MAX_FOLDER_DEPTH } from '../constants';
import { DAY_MS, getTrashRetentionDays, isTrashPath, parseTrashKey, TRASH_PREFIX } from '../trash-policy';
import { clearUsageCache } from './queries';

export type TrashMedia = MediaFile & { originalKey: string; trashedAt: string; expiresAt: string };

export async function trashFiles(keys: string[], now = Date.now()) {
  const days = getTrashRetentionDays();
  const tasks = [...new Set(keys)].map(key => {
    const originalKey = normalizePath(key);
    if (!originalKey || originalKey.endsWith('/') || getDepth(originalKey) > MAX_FOLDER_DEPTH + 1 || isTrashPath(originalKey) || hasPeriodOnlyPathSegment(originalKey)) {
      throw new R2ActionError('無效的媒體路徑');
    }
    const trashKey = `${TRASH_PREFIX}${String(now + days * DAY_MS).padStart(13, '0')}/${String(now).padStart(13, '0')}-${crypto.randomUUID()}/${originalKey}`;
    if (!parseTrashKey(trashKey)) throw new R2ActionError('無效的媒體路徑，無法移入垃圾桶');
    if (new TextEncoder().encode(trashKey).length > 1024) throw new R2ActionError('媒體路徑太長，無法移入垃圾桶');
    return { originalKey, trashKey };
  });
  for (const { originalKey, trashKey } of tasks) {
    try {
      await copyObjectWithinBucket(originalKey, trashKey);
    } catch (error) {
      // 重試已完成的移入操作時來源已不在，略過即可，不新增空項目或重複副本。
      if (error instanceof R2ActionError && error.status === 404) continue;
      throw error;
    }
    // 複製已確認後才移除原物件；若刪除失敗，保留可救回的副本。
    await deleteObjects([originalKey]);
  }
  clearUsageCache();
}

export async function listTrash(options: { cursor?: string } = {}) {
  const parsed = await listPageForClient(TRASH_PREFIX, { cursor: options.cursor, limit: 100, metadata: true });
  const files: TrashMedia[] = parsed.contents.flatMap(item => {
    const record = parseTrashKey(item.key);
    if (!record) return [];
    return [{ ...item, url: encodeKeyForUrl(item.key, true),
      thumbnailUrl: thumbnailKey(item.customMetadata) ? encodeKeyForUrl(item.key, true) + '&thumb=1' : undefined,
      type: inferType(record.originalKey), originalKey: record.originalKey,
      trashedAt: new Date(record.trashedAt).toISOString(), expiresAt: new Date(record.expiresAt).toISOString(),
    }];
  });
  return { files, nextCursor: parsed.nextCursor ?? null, retentionDays: getTrashRetentionDays() };
}

function requireTrashRecord(key: string) {
  const record = parseTrashKey(key);
  if (!record) throw new R2ActionError('無效的垃圾桶項目');
  return record;
}

export async function restoreTrashFile(key: string, now = Date.now()) {
  const record = requireTrashRecord(key);
  if (record.expiresAt <= now) throw new R2ActionError('項目已到期，無法還原', 410);
  if (getDepth(record.originalKey) > MAX_FOLDER_DEPTH + 1) throw new R2ActionError('原路徑超過資料夾層數上限');
  // 只需要知道原位置是不是空的，各讀一筆就夠，不必把同名資料夾底下全部列完。
  const [fileExists, folderExists] = await Promise.all([objectExists(record.originalKey), prefixHasObjects(record.originalKey)]);
  if (fileExists || folderExists) {
    throw new R2ActionError('原位置已有同名項目，請先移動或重新命名該項目', 409);
  }
  // R2 的目的地條件在提交時檢查，避免同時還原覆寫另一個檔案。
  await copyObjectWithinBucket(key, record.originalKey);
  await deleteObjects([key]);
  clearUsageCache();
  return { key: record.originalKey, url: encodeKeyForUrl(record.originalKey), type: inferType(record.originalKey) } satisfies MediaFile;
}

export async function permanentlyDeleteTrashFile(key: string) {
  requireTrashRecord(key);
  const object = await getBucket().head(key);
  if (object) await removeTrashObjects([object]);
  clearUsageCache();
}

async function removeTrashObjects(objects: { key: string; size: number; customMetadata?: Record<string, string> }[]) {
  const keys = objects.map(object => object.key);
  let bytes = 0;
  for (const object of objects) {
    bytes += object.size;
    const thumb = thumbnailKey(object.customMetadata);
    if (thumb) {
      keys.push(thumb);
      const size = Number(object.customMetadata?.albumthumbsize);
      if (Number.isSafeInteger(size) && size > 0) bytes += size;
      else recordBytes();
    }
  }
  await deleteObjects(keys);
  recordBytes(-bytes);
}

/** 每次最多讀五頁，每頁一百筆；只清理本功能建立且已到期的媒體。 */
export async function purgeExpiredTrash(now = Date.now()) {
  let cursor: string | undefined;
  let deleted = 0;
  for (let page = 0; page < 5; page++) {
    const result = await listPage(TRASH_PREFIX, { cursor, limit: 100, metadata: true });
    const expired = result.contents.filter(item => {
      const record = parseTrashKey(item.key);
      return record && record.expiresAt <= now;
    });
    if (expired.length) { await removeTrashObjects(expired); deleted += expired.length; clearUsageCache(); }
    // 到期時間是 key 的第一段，後續頁面不會有更早到期的項目。
    if (result.contents.some(item => { const record = parseTrashKey(item.key); return record && record.expiresAt > now; }) || !result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return deleted;
}
