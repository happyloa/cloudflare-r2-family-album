// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { FakeR2Bucket } from '../fixtures/fake-r2-bucket';

const bucket = new FakeR2Bucket();
(env as unknown as Record<string, unknown>).ALBUM_BUCKET = bucket;
const { storage, copyFailures, copyConflicts, copyArrivals, calls, listResponses } = bucket;
const ops = (op: string) => calls.filter(call => call.op === op);

import { batchDelete, batchMove, createFolder, listMedia, moveFile, moveFolder, renameFile, renameFolder, uploadFilesToR2 } from '@/lib/r2';
import { listTrash, permanentlyDeleteTrashFile, purgeExpiredTrash, restoreTrashFile, trashFiles } from '@/lib/r2/trash';
import { calculateBucketUsage, clearUsageCache } from '@/lib/r2';
import { DAY_MS, parseTrashKey, TRASH_PREFIX } from '@/lib/trash-policy';

describe('R2 operations with an isolated fake bucket', () => {
  beforeEach(() => {
    bucket.reset(); clearUsageCache(); vi.unstubAllEnvs();
    vi.stubEnv('TRASH_RETENTION_DAYS', '15');
  });

  it('creates, lists, renames and moves folders and media without losing contents', async () => {
    await createFolder('', 'trip');
    storage.set('trip/photo.jpg', 123);
    expect((await listMedia('')).folders).toEqual([{ key: 'trip', name: 'trip' }]);
    await renameFolder('trip', 'journey');
    await renameFile('journey/photo.jpg', 'memory');
    await batchMove([{ key: 'journey/memory.jpg', isFolder: false }], 'family/holiday');
    expect([...storage.keys()]).toEqual(['journey/', 'family/holiday/memory.jpg']);
    await moveFolder('journey', 'year');
    expect(storage.has('year/journey/')).toBe(true);
  });

  it('keeps the upload date after moving and renaming, and falls back to the R2 date without an upload id', async () => {
    const uploadedAt = Date.UTC(2024, 4, 6);
    const key = `${uploadedAt}-12345678-abcd-4abc-9abc-123456789abc-photo.jpg`;
    storage.set(key, 1); storage.set('trip/', 0); storage.set('trip/plain.jpg', 1);
    await renameFile(key, 'beach');
    await moveFile((await listMedia('')).files[0].key, 'trip');
    await renameFolder('trip', 'journey');
    const dates = Object.fromEntries((await listMedia('journey')).files.map(file => [file.key.split('-').at(-1), file.lastModified]));
    expect(dates['beach.jpg']).toBe(new Date(uploadedAt).toISOString());
    expect(dates['journey/plain.jpg']).toBeTruthy();
    expect(dates['journey/plain.jpg']).not.toBe(dates['beach.jpg']);
  });

  it('keeps dollar signs in folder names literal when renaming, moving and dissolving', async () => {
    storage.set('trip/photo.jpg', 1);
    expect(await renameFolder('trip', 'A$$B')).toEqual({ key: 'A$$B', name: 'A$$B' });
    expect(Object.fromEntries(storage)).toEqual({ 'A$$B/photo.jpg': 1 });
    await renameFolder('A$$B', '$&');
    expect(Object.fromEntries(storage)).toEqual({ '$&/photo.jpg': 1 });
    storage.set("$'/", 0);
    await moveFolder('$&', "$'");
    expect(Object.fromEntries(storage)).toEqual({ "$'/": 0, "$'/$&/photo.jpg": 1 });
    await batchDelete([{ key: "$'/$&", isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ "$'/": 0, "$'/photo.jpg": 1 });
  });

  it('refuses a folder key whose listing prefix differs instead of writing truncated names', async () => {
    storage.set('a/photo.jpg', 1); storage.set('t/', 0);
    await expect(renameFolder('a/ / /', 'b')).rejects.toThrow('Listed key is outside the source folder');
    await expect(moveFolder('a/ / /', 't')).rejects.toThrow('Invalid folder');
    expect(Object.fromEntries(storage)).toEqual({ 'a/photo.jpg': 1, 't/': 0 });
  });

  it('dissolves a folder while preserving its photos and resolving name conflicts', async () => {
    storage.set('photo.jpg', 1); storage.set('trip/', 0); storage.set('trip/photo.jpg', 2);
    storage.set('trip/child/video.mp4', 3);
    await batchDelete([{ key: 'trip', isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ 'photo.jpg': 1, 'photo (2).jpg': 2, 'child/video.mp4': 3 });
    await batchDelete([{ key: 'photo (2).jpg', isFolder: false }]);
    expect(storage.has('photo (2).jpg')).toBe(false);
  });

  it('dissolves a root folder by listing only its destinations instead of the whole bucket', async () => {
    for (let index = 0; index < 1100; index++) storage.set(`other/${index}.jpg`, 1);
    storage.set(`${TRASH_PREFIX}old/photo.jpg`, 1);
    storage.set('photo.jpg', 2); storage.set('child/', 0); storage.set('child/a.jpg', 3);
    storage.set('trip/', 0); storage.set('trip/photo.jpg', 4); storage.set('trip/child/a.jpg', 5); storage.set('trip/new/b.jpg', 6);
    await batchDelete([{ key: 'trip', isFolder: true }]);
    expect(storage.get('photo (2).jpg')).toBe(4);
    expect(storage.get('child/a (2).jpg')).toBe(5);
    expect(storage.get('new/b.jpg')).toBe(6);
    expect(storage.get(`${TRASH_PREFIX}old/photo.jpg`)).toBe(1);
    expect([...storage.keys()].some(key => key.startsWith('trip/'))).toBe(false);
    expect(ops('list').map(call => [call.key, call.delimiter ?? null])).toEqual([['trip/', null], ['', '/'], ['child/', '/']]);
  });

  it('restores an empty child marker that maps onto an implicit dissolved folder', async () => {
    storage.set('trip/trip/', 0); storage.set('trip/a.jpg', 1);
    await batchDelete([{ key: 'trip', isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ 'trip/': 0, 'a.jpg': 1 });
  });

  it('limits each delete request to ten items including folders before touching storage', async () => {
    const folders = Array.from({ length: 11 }, (_, index) => ({ key: `folder-${index}`, isFolder: true }));
    folders.forEach(folder => storage.set(`${folder.key}/`, 0));
    await expect(batchDelete(folders)).rejects.toMatchObject({ status: 400, message: '每次最多刪除 10 個項目，請分批操作' });
    expect(calls).toHaveLength(0);
    expect(storage.size).toBe(11);
    await batchDelete(folders.slice(0, 10));
    expect([...storage.keys()]).toEqual(['folder-10/']);
    expect(ops('list')).toHaveLength(10);
  });

  it('checks a folder destination with one single-key listing and does not list it again', async () => {
    storage.set('year/', 0); storage.set('trip/a.jpg', 1); storage.set('trip/b.jpg', 2);
    await moveFolder('trip', 'year');
    expect(Object.fromEntries(storage)).toEqual({ 'year/': 0, 'year/trip/a.jpg': 1, 'year/trip/b.jpg': 2 });
    expect(ops('list').filter(call => call.key === 'year/trip/').map(call => call.limit)).toEqual([1]);

    calls.length = 0;
    for (let index = 0; index < 1500; index++) storage.set(`year/other/${index}.jpg`, 1);
    storage.set('other/a.jpg', 1);
    await expect(moveFolder('other', 'year')).rejects.toMatchObject({ status: 409 });
    expect(ops('list')).toHaveLength(1);
    expect(ops('put')).toHaveLength(0);
  });

  it('keeps numeric-looking and space-padded keys and cursors exactly as stored', async () => {
    for (const key of ['007', '0x1A', '1e3', '2024.10', ' spaced.jpg ']) storage.set(key, 1);
    const listing = await listMedia('');
    expect(listing.files.map(file => file.key)).toEqual([' spaced.jpg ', '007', '0x1A', '1e3', '2024.10']);
    expect(listing.files[1].url).toBe('/api/media?file=007');
    const page = await listMedia('', { limit: 2 });
    expect(page.nextCursor).toBe('007');
    expect((await listMedia('', { cursor: page.nextCursor!, limit: 1 })).files.map(file => file.key)).toEqual(['0x1A']);
    await renameFile('007', '008');
    await batchDelete([{ key: '1e3', isFolder: false }]);
    expect([...storage.keys()].filter(key => !key.startsWith(TRASH_PREFIX)).sort()).toEqual([' spaced.jpg ', '008', '0x1A', '2024.10']);
    expect((await listTrash()).files.map(file => file.originalKey)).toEqual(['1e3']);
  });

  it('checks direct filenames without scanning unrelated nested media', async () => {
    storage.set('photo.jpg', 1);
    for (let index = 0; index < 1100; index++) storage.set(`nested/${index}.jpg`, 2);
    await renameFile('photo.jpg', 'renamed');
    expect(storage.get('renamed.jpg')).toBe(1);
    expect(storage.get('nested/1099.jpg')).toBe(2);
    expect(ops('list')).toHaveLength(1);
  });

  it('shares one paginated usage scan across concurrent and forced refreshes', async () => {
    for (let index = 0; index < 1001; index++) storage.set(`photo-${index}.jpg`, 2);
    const usage = await Promise.all([calculateBucketUsage(), calculateBucketUsage(true), calculateBucketUsage()]);
    expect(usage).toEqual(Array.from({ length: 3 }, () => ({ totalBytes: 2002 })));
    expect(ops('list')).toHaveLength(2);
  });

  it('retries a failed usage scan without retaining a rejected shared request', async () => {
    storage.set('photo.jpg', 2);
    listResponses.push(() => { throw new Error('R2 unavailable'); });
    await expect(calculateBucketUsage()).rejects.toThrow();
    expect(await calculateBucketUsage()).toEqual({ totalBytes: 2 });
    expect(calls).toHaveLength(2);
  });

  it('does not put an older scan back in the cache after a write invalidates it', async () => {
    let release!: (result: R2Objects) => void;
    const delayed = new Promise<R2Objects>(resolve => { release = resolve; });
    listResponses.push(() => delayed);
    const older = calculateBucketUsage();
    clearUsageCache();
    storage.set('photo.jpg', 2);
    expect(await calculateBucketUsage()).toEqual({ totalBytes: 2 });
    release({ objects: [{ key: 'photo.jpg', size: 1, uploaded: new Date() } as R2Object], delimitedPrefixes: [], truncated: false });
    expect(await older).toEqual({ totalBytes: 1 });
    expect(await calculateBucketUsage()).toEqual({ totalBytes: 2 });
    expect(calls).toHaveLength(2);
  });

  it('shares the destination listing across a bounded batch and resolves duplicate names', async () => {
    const items = Array.from({ length: 10 }, (_, index) => ({ key: `source-${index}/photo.jpg`, isFolder: false }));
    items.forEach((item, index) => storage.set(item.key, index + 1));
    await batchMove(items, 'destination');
    expect(storage.size).toBe(10);
    expect(storage.get('destination/photo.jpg')).toBe(1);
    expect(storage.get('destination/photo (10).jpg')).toBe(10);
    // 共用 1 次目的地列表（同名資料夾也從這裡判斷）；每項再各 1 次讀出、寫入與刪除來源。
    expect(ops('list')).toHaveLength(1);
    expect(calls).toHaveLength(31);
    calls.length = 0;
    await expect(batchMove([...items, { key: 'extra.jpg', isFolder: false }], 'destination')).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(0);
  });

  it('blocks a file from landing on a same-named folder without listing once per file', async () => {
    storage.set('destination/photo.jpg/inner.jpg', 1); storage.set('photo.jpg', 2); storage.set('other.jpg', 3);
    await expect(batchMove([{ key: 'photo.jpg', isFolder: false }], 'destination')).rejects.toMatchObject({ status: 409 });
    storage.set('renamed.jpg/inner.jpg', 4);
    await expect(renameFile('other.jpg', 'renamed')).rejects.toMatchObject({ status: 409 });
    expect(ops('put')).toHaveLength(0);
    expect(ops('list')).toHaveLength(2);
    expect(storage.get('photo.jpg')).toBe(2);
    expect(storage.get('other.jpg')).toBe(3);
  });

  it('also blocks a file that matches a folder moved earlier in the same batch', async () => {
    storage.set('first.png', 1); storage.set('clip.jpg/inner.jpg', 2); storage.set('source/clip.jpg', 3);
    await expect(batchMove([
      { key: 'first.png', isFolder: false }, { key: 'clip.jpg', isFolder: true }, { key: 'source/clip.jpg', isFolder: false },
    ], 'destination')).rejects.toMatchObject({ status: 409 });
    expect(Object.fromEntries(storage)).toEqual({ 'destination/first.png': 1, 'destination/clip.jpg/inner.jpg': 2, 'source/clip.jpg': 3 });
  });

  it('skips media that already left when a trash request is retried, without a separate existence check', async () => {
    storage.set('here.jpg', 5);
    await batchDelete([{ key: 'gone.jpg', isFolder: false }, { key: 'here.jpg', isFolder: false }]);
    expect(ops('head')).toHaveLength(0);
    expect((await listTrash()).files.map(file => file.originalKey)).toEqual(['here.jpg']);
    expect(storage.has('here.jpg')).toBe(false);
  });

  it('keeps the upload id when renaming so the media keeps its upload time and list position', async () => {
    const id = '1700000000000-0f8fad5b-d9cb-469f-a165-70867728950e-';
    storage.set(`trip/${id}IMG_0001.jpg`, 1);
    await renameFile(`trip/${id}IMG_0001.jpg`, '海邊');
    expect([...storage.keys()]).toEqual([`trip/${id}海邊.jpg`]);
  });

  it('reports a vanished source with a message that does not point to the trash', async () => {
    await expect(renameFile('gone.jpg', 'renamed')).rejects.toMatchObject({ status: 404, message: '項目已不存在，請重新整理後再試' });
    expect(ops('delete')).toHaveLength(0);
  });

  it('keeps the source and removes the unconfirmed copy when the written size differs', async () => {
    storage.set('original.jpg', 123); copyFailures.add('original.jpg');
    await expect(renameFile('original.jpg', 'renamed')).rejects.toThrow('R2 did not confirm the object copy');
    expect(Object.fromEntries(storage)).toEqual({ 'original.jpg': 123 });
    expect(ops('delete').map(call => call.key)).toEqual(['renamed.jpg']);
  });

  it.each([
    { action: 'rename', sourceKey: 'original.jpg', targetKey: 'renamed.jpg', run: () => renameFile('original.jpg', 'renamed') },
    { action: 'move', sourceKey: 'original.jpg', targetKey: 'trip/original.jpg', run: () => moveFile('original.jpg', 'trip') },
  ])('preserves both files when a concurrent $action claims the destination', async ({ sourceKey, targetKey, run }) => {
    storage.set(sourceKey, 123);
    copyArrivals.set(targetKey, 999);
    await expect(run()).rejects.toMatchObject({ status: 409, message: '目的地已有同名項目，請重新整理後再試' });
    expect(Object.fromEntries(storage)).toEqual({ [sourceKey]: 123, [targetKey]: 999 });
    expect(ops('put')[0]?.ifNoneMatch).toBe('*');
    expect(ops('delete')).toHaveLength(0);
  });

  it('rejects moving a nested subtree beyond the maximum depth before copying anything', async () => {
    storage.set('trip/', 0); storage.set('trip/child/photo.jpg', 123);
    await expect(moveFolder('trip', 'year')).rejects.toThrow(/層/);
    expect(storage.has('trip/child/photo.jpg')).toBe(true);
    expect(ops('put')).toHaveLength(0);
  });

  it('rolls back completed folder copies when another copy fails', async () => {
    storage.set('trip/a.jpg', 1); storage.set('trip/b.jpg', 2); copyFailures.add('trip/b.jpg');
    await expect(renameFolder('trip', 'renamed')).rejects.toThrow('R2 did not confirm the object copy');
    expect(Object.fromEntries(storage)).toEqual({ 'trip/a.jpg': 1, 'trip/b.jpg': 2 });
  });

  it.each([
    { action: 'rename', targetPrefix: 'renamed', run: () => renameFolder('trip', 'renamed') },
    { action: 'move', targetPrefix: 'year/trip', run: () => moveFolder('trip', 'year') },
  ])('rolls back only owned copies when a concurrent folder $action claims a destination', async ({ targetPrefix, run }) => {
    storage.set('trip/a.jpg', 1); storage.set('trip/b.jpg', 2);
    copyArrivals.set(`${targetPrefix}/b.jpg`, 999);
    await expect(run()).rejects.toMatchObject({ status: 409 });
    expect(Object.fromEntries(storage)).toEqual({ 'trip/a.jpg': 1, 'trip/b.jpg': 2, [`${targetPrefix}/b.jpg`]: 999 });
    expect(ops('put').every(call => call.ifNoneMatch === '*')).toBe(true);
  });

  it('preserves existing directory markers when a dissolve copy fails and rolls back', async () => {
    storage.set('child/', 99); storage.set('trip/', 0); storage.set('trip/child/', 0);
    storage.set('trip/child/a.jpg', 1); storage.set('trip/child/b.jpg', 2);
    const originalStorage = Object.fromEntries(storage);
    copyFailures.add('trip/child/b.jpg');
    await expect(batchDelete([{ key: 'trip', isFolder: true }])).rejects.toThrow('R2 did not confirm the object copy');
    expect(Object.fromEntries(storage)).toEqual(originalStorage);
    expect(ops('put').some(call => call.key === 'child/')).toBe(false);
  });

  it('keeps the existing parent marker when dissolving its child folder', async () => {
    storage.set('year/', 99); storage.set('year/trip/', 0); storage.set('year/trip/photo.jpg', 1);
    await batchDelete([{ key: 'year/trip', isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ 'year/': 99, 'year/photo.jpg': 1 });
    expect(ops('put').some(call => call.key === 'year/')).toBe(false);
  });

  it('preserves an empty child folder that maps onto the source marker during dissolve', async () => {
    storage.set('trip/', 0); storage.set('trip/trip/', 0);
    await batchDelete([{ key: 'trip', isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ 'trip/': 0 });
    expect(ops('put')).toHaveLength(0);
  });

  it('preserves an implicit parent when dissolving its only empty child', async () => {
    storage.set('year/trip/', 0);
    await batchDelete([{ key: 'year/trip', isFolder: true }]);
    expect(Object.fromEntries(storage)).toEqual({ 'year/': 0 });
  });

  it('uses distinct keys for simultaneous same-name uploads and reports actual file metadata', async () => {
    const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    const upload = () => uploadFilesToR2([{ file, contentType: 'image/jpeg' }]);
    const [first, second] = await Promise.all([upload(), upload()]);
    expect(first.media[0].key).not.toBe(second.media[0].key);
    expect(first.media[0]).toMatchObject({ size: 5, lastModified: expect.any(String) });
    expect(storage.size).toBe(2);
    expect(bucket.contentTypes.get(first.media[0].key)).toBe('image/jpeg');
  });

  it('starts retention when media enters trash and hides it from public browsing while counting its bytes', async () => {
    const now = Date.UTC(2026, 9, 13, 10);
    storage.set('trip/old.jpg', 123);
    await trashFiles(['trip/old.jpg'], now);
    const key = [...storage.keys()][0];
    expect(parseTrashKey(key)).toEqual({ originalKey: 'trip/old.jpg', trashedAt: now, expiresAt: now + 15 * DAY_MS });
    expect((await listTrash()).files[0]).toMatchObject({ originalKey: 'trip/old.jpg', trashedAt: new Date(now).toISOString() });
    expect((await listMedia()).folders).toEqual([]);
    await expect(listMedia(TRASH_PREFIX)).rejects.toMatchObject({ status: 403 });
    expect(await calculateBucketUsage(true)).toEqual({ totalBytes: 123 });
  });

  it('applies custom retention only to new entries and refuses invalid configuration before copying', async () => {
    const now = Date.UTC(2026, 9, 13);
    storage.set('first.jpg', 1); await trashFiles(['first.jpg'], now);
    vi.stubEnv('TRASH_RETENTION_DAYS', '3');
    storage.set('second.jpg', 2); await trashFiles(['second.jpg'], now);
    expect((await listTrash()).files.map(file => Date.parse(file.expiresAt) - now).sort((a, b) => a - b)).toEqual([3 * DAY_MS, 15 * DAY_MS]);
    vi.stubEnv('TRASH_RETENTION_DAYS', '1.5');
    storage.set('third.jpg', 3);
    calls.length = 0;
    await expect(trashFiles(['third.jpg'], now)).rejects.toThrow('TRASH_RETENTION_DAYS');
    expect(calls).toHaveLength(0); expect(storage.has('third.jpg')).toBe(true);
  });

  it('rejects folders named like the trash namespace at any depth instead of creating hidden trash objects', async () => {
    const nested = `a/${TRASH_PREFIX.slice(0, -1)}`;
    const file = new File(['x'], 'p.png', { type: 'image/png' });
    await expect(uploadFilesToR2([{ file, contentType: 'image/png' }], nested)).rejects.toMatchObject({ status: 400 });
    // 外部程式直接寫進 bucket 的巢狀同名資料夾，不能被移動或解散成真正的垃圾桶路徑。
    storage.set(`${nested}/x.png`, 1);
    await expect(moveFolder(nested, '')).rejects.toMatchObject({ status: 400 });
    await expect(batchDelete([{ key: 'a', isFolder: true }])).rejects.toMatchObject({ status: 400 });
    expect([...storage.keys()]).toEqual([`${nested}/x.png`]);
    // 既有的同名資料夾仍可以單獨解散，內容回到上一層。
    await batchDelete([{ key: nested, isFolder: true }]);
    expect([...storage.keys()]).toEqual(['a/x.png']);
  });

  it('keeps media when moving to trash fails and rejects access through ordinary album mutations', async () => {
    storage.set('photo.jpg', 123); copyFailures.add('photo.jpg');
    await expect(trashFiles(['photo.jpg'])).rejects.toThrow('R2 did not confirm the object copy');
    expect(Object.fromEntries(storage)).toEqual({ 'photo.jpg': 123 });
    expect(ops('delete').some(call => call.key === 'photo.jpg')).toBe(false);
    // 清掉模擬的複製失敗，下面的拒絕才確定來自保留路徑檢查。
    copyFailures.clear();
    calls.length = 0;
    await expect(createFolder('', TRASH_PREFIX.slice(0, -1))).rejects.toMatchObject({ status: 400, message: '此名稱保留給垃圾桶使用' });
    await expect(batchMove([{ key: 'photo.jpg', isFolder: false }], TRASH_PREFIX)).rejects.toMatchObject({ status: 400, message: '垃圾桶路徑不能用於一般相簿操作' });
    await expect(trashFiles(['invalid\u0000.jpg'])).rejects.toMatchObject({ status: 400, message: '無效的媒體路徑，無法移入垃圾桶' });
    expect(calls).toHaveLength(0);
    expect(storage.get('photo.jpg')).toBe(123);
  });

  it('restores Unicode media to its original path and refuses to overwrite existing media', async () => {
    const now = Date.UTC(2026, 9, 13);
    const original = '旅行/記憶&照片.jpg';
    storage.set(original, 321); await trashFiles([original], now);
    const key = [...storage.keys()][0];
    storage.set(original, 999);
    await expect(restoreTrashFile(key, now)).rejects.toMatchObject({ status: 409 });
    expect(storage.get(original)).toBe(999); expect(storage.get(key)).toBe(321);
    storage.delete(original);
    const media = await restoreTrashFile(key, now);
    expect(media.key).toBe(original); expect(storage.get(original)).toBe(321); expect(storage.has(key)).toBe(false);
    expect(ops('put').find(call => call.key === original)?.ifNoneMatch).toBe('*');
  });

  it('preserves the trash copy when a concurrent restore claims the original name', async () => {
    const now = Date.UTC(2026, 9, 13);
    storage.set('photo.jpg', 123); await trashFiles(['photo.jpg'], now);
    const key = [...storage.keys()][0]; copyConflicts.add('photo.jpg');
    await expect(restoreTrashFile(key, now)).rejects.toMatchObject({ status: 409 });
    expect(storage.get(key)).toBe(123);
    await expect(restoreTrashFile(key, now + 15 * DAY_MS)).rejects.toMatchObject({ status: 410 });
  });

  it('purges only due valid trash entries, follows pagination and stops before future entries', async () => {
    const now = Date.UTC(2026, 9, 13);
    for (let index = 0; index < 150; index++) storage.set(`old-${index}.jpg`, 1);
    await trashFiles([...storage.keys()], now - 15 * DAY_MS);
    storage.set('future.jpg', 2); await trashFiles(['future.jpg'], now);
    storage.set('ordinary.jpg', 3); storage.set(`${TRASH_PREFIX}unknown-object.jpg`, 4);
    calls.length = 0;
    expect(await purgeExpiredTrash(now)).toBe(150);
    expect(storage.has('ordinary.jpg')).toBe(true);
    expect(storage.has(`${TRASH_PREFIX}unknown-object.jpg`)).toBe(true);
    expect((await listTrash()).files.map(file => file.originalKey)).toEqual(['future.jpg']);
    expect(ops('list')).toHaveLength(3);
    await expect(permanentlyDeleteTrashFile('ordinary.jpg')).rejects.toThrow();
  });


  it('refuses folder operations too large for one request before the first write', async () => {
    vi.stubEnv('MAX_FOLDER_OPERATION_OBJECTS', '3');
    for (const key of ['big/', 'big/1.jpg', 'big/2.jpg', 'big/3.jpg', 'small/', 'small/a.jpg', 'other/', 'other/b.jpg', 't/']) storage.set(key, 1);
    const before = Object.fromEntries(storage);
    await expect(renameFolder('big', 'renamed')).rejects.toMatchObject({ status: 400, message: expect.stringContaining('4 個項目') });
    await expect(moveFolder('big', 't')).rejects.toMatchObject({ status: 400 });
    await expect(batchDelete([{ key: 'big', isFolder: true }])).rejects.toMatchObject({ status: 400 });
    expect(ops('put')).toHaveLength(0); expect(ops('delete')).toHaveLength(0);
    expect(Object.fromEntries(storage)).toEqual(before);
    // 一次選多個資料夾時合併計算：第一個搬完，第二個在寫入前被擋下。
    await expect(batchMove([{ key: 'small', isFolder: true }, { key: 'other', isFolder: true }], 't')).rejects.toMatchObject({ status: 400 });
    expect(storage.has('t/small/a.jpg')).toBe(true); expect(storage.has('other/b.jpg')).toBe(true); expect(storage.has('t/other/b.jpg')).toBe(false);
    vi.stubEnv('MAX_FOLDER_OPERATION_OBJECTS', 'many');
    await expect(renameFolder('other', 'renamed')).rejects.toThrow('MAX_FOLDER_OPERATION_OBJECTS');
    expect(storage.has('other/b.jpg')).toBe(true);
  });

  it('keeps the largest allowed folder inside the Workers Free limit of 1,000 R2 calls per request', async () => {
    // 留約 50 次給同一批的其他項目與失敗時的回滾。
    const fill = (folder: string) => { storage.set(`${folder}/`, 0); for (let index = 0; index < 449; index++) storage.set(`${folder}/${index}.jpg`, 1); };
    fill('a'); storage.set('t/', 0);
    await renameFolder('a', 'b');
    expect(bucket.requests).toBeLessThan(950); bucket.requests = 0;
    await moveFolder('b', 't');
    expect(bucket.requests).toBeLessThan(950); bucket.requests = 0;
    await batchDelete([{ key: 't/b', isFolder: true }]);
    expect(bucket.requests).toBeLessThan(950);
    expect([...storage.keys()].filter(key => key.startsWith('t/') && key.endsWith('.jpg'))).toHaveLength(449);
    storage.set('t/extra.jpg', 1); storage.set('t/extra-2.jpg', 1);
    await expect(renameFolder('t', 'u')).rejects.toMatchObject({ status: 400, message: expect.stringContaining('上限 450 個') });
  });

  it('reports invalid input as a 400 the interface can show', async () => {
    const upload = (name: string, prefix = '') => uploadFilesToR2([{ file: new File(['x'], name, { type: 'image/png' }), contentType: 'image/png' }], prefix);
    await expect(upload('..a.png')).rejects.toMatchObject({ status: 400, message: '檔案名稱包含無效路徑片段' });
    await expect(upload(`${'a'.repeat(252)}.png`)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('255') });
    await expect(upload('***')).rejects.toMatchObject({ status: 400, message: '名稱無效，請換一個名稱' });
    await expect(upload('a.png', 'a/b/c')).rejects.toMatchObject({ status: 400, message: expect.stringContaining('兩層') });
    await expect(renameFile('/', 'b.jpg')).rejects.toMatchObject({ status: 400, message: '項目路徑無效' });
    await expect(batchDelete([{ key: '/', isFolder: false }])).rejects.toMatchObject({ status: 400, message: '項目路徑無效' });
    await expect(createFolder('a/../b', 'trip')).rejects.toMatchObject({ status: 400, message: '資料夾路徑無效' });
    expect(calls).toHaveLength(0);
  });

  it('calls only a failing client cursor an expired page and keeps the original error for internal paging', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = (message: string) => () => { throw new Error(message); };
    listResponses.push(fail('invalid cursor'));
    await expect(listMedia('', { cursor: 'stale' })).rejects.toMatchObject({ status: 400, message: '分頁已失效，請重新整理頁面' });
    listResponses.push(fail('invalid cursor'));
    await expect(listTrash({ cursor: 'stale' })).rejects.toMatchObject({ status: 400, message: '分頁已失效，請重新整理頁面' });
    expect(warn).toHaveBeenCalledTimes(2);
    listResponses.push(fail('R2 unavailable'));
    await expect(listMedia('')).rejects.toThrow('R2 unavailable');
    // 內部翻頁第二頁失敗時，錯誤原樣往上丟。
    listResponses.push(() => ({ objects: [], delimitedPrefixes: [], truncated: true, cursor: 'next' }) as R2Objects, fail('R2 unavailable'));
    await expect(calculateBucketUsage()).rejects.toThrow('R2 unavailable');
    storage.set('a/photo.jpg', 1);
    listResponses.push(() => ({ objects: [], delimitedPrefixes: [], truncated: true, cursor: 'next' }) as R2Objects, fail('R2 unavailable'));
    await expect(renameFolder('a', 'b')).rejects.toThrow('R2 unavailable');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
