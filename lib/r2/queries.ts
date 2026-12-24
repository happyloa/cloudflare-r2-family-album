import { persistentUsage } from '../album-context';
import {
  BucketUsage,
  MediaFile,
  MediaListing,
  buildFolderKey,
  encodeKeyForUrl,
  inferType, thumbnailKey,
  listPage,
  listPageForClient,
  R2ActionError,
} from "./core";
import { isReservedPath } from '../trash-policy';
import { getUploadTime } from '../media-name';
import { normalizePath } from '../path';

// 取得媒體列表 (包含資料夾與檔案)
type ListMediaOptions = {
  cursor?: string;
  limit?: number;
};

export async function listMedia(prefix = "", options: ListMediaOptions = {}): Promise<MediaListing> {
  const normalizedPrefix = normalizePath(prefix);
  if (isReservedPath(normalizedPrefix)) throw new R2ActionError('垃圾桶須由管理模式查看', 403);
  const searchPrefix = buildFolderKey(normalizedPrefix);

  const { folders, contents, nextCursor } = await listPageForClient(searchPrefix, {
    metadata: true,
    cursor: options.cursor,
    delimiter: "/",
    limit: options.limit,
  });

  const files: MediaFile[] = contents.filter(item => !isReservedPath(item.key)).map((item) => ({
    key: item.key,
    url: encodeKeyForUrl(item.key),
    ...(thumbnailKey(item.customMetadata) ? { thumbnailUrl: encodeKeyForUrl(item.key) + '&thumb=1' } : {}),
    type: inferType(item.key),
    size: item.size,
    lastModified: getUploadTime(item.key) ?? item.lastModified,
  }));

  return {
    prefix: normalizedPrefix,
    folders: folders.filter(folder => !isReservedPath(folder.key)),
    files,
    nextCursor: nextCursor ?? null,
  } satisfies MediaListing;
}

// 整個 Bucket 的已使用容量（以位元組為單位）。統計存在 Durable Object，沒有統計、過期或強制更新時才重新掃描。
export async function calculateBucketUsage(force = false): Promise<BucketUsage> {
  return persistentUsage(force, scanBucketUsage);
}

async function scanBucketUsage(): Promise<BucketUsage> {
  let cursor: string | undefined;
  let totalBytes = 0;

  do {
    const page = await listPage("", { cursor, includePrefixObject: true });
    totalBytes += page.contents.reduce((sum, item) => sum + item.size, 0);
    cursor = page.nextCursor;
  } while (cursor);

  return { totalBytes } satisfies BucketUsage;
}
