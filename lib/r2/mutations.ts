import { recordBytes } from '../album-context';
import { THUMB_PREFIX } from '../trash-policy';
import { MAX_FOLDER_DEPTH, MAX_MOVE_ITEMS_PER_REQUEST, MAX_TRASH_ITEMS_PER_REQUEST } from "@/lib/constants";
import type { ValidatedUploadFile } from "@/lib/upload/media-validation";

import { getBaseName, getDepth, getParentPath, hasPeriodOnlyPathSegment, isPeriodOnlyPathSegment, normalizePath, sanitizeName } from "../path";

import {
  FolderItem,
  MediaFile,
  buildFolderKey,
  collectKeys,
  copyObjectWithinBucket,
  deleteObjects,
  encodeKeyForUrl,
  inferType, thumbnailKey,
  listDirectEntries,
  objectExists,
  prefixHasObjects,
  putObject,
  R2ActionError,
} from "./core";
import { UPLOAD_ID_PREFIX } from "../media-name";
import { clearUsageCache } from "./queries";
import { getTrashRetentionDays, hasTrashSegment, isTrashPath } from '../trash-policy';
import { trashFiles } from './trash';

const MAX_FILE_NAME_LENGTH = 255;
const COPY_CONCURRENCY = 4;

export type UploadFailure = {
  name: string;
  error: string;
};

type UploadFilesResult = {
  media: MediaFile[];
  failures: UploadFailure[];
};

// ── 檔名衝突處理 ──

function extractExtension(name: string) {
  const lastDot = name.lastIndexOf(".");
  return lastDot >= 0 ? name.slice(lastDot) : "";
}

function removeTrailingExtension(name: string, extension: string) {
  if (!extension) return name;
  return name.toLowerCase().endsWith(extension.toLowerCase())
    ? name.slice(0, -extension.length)
    : name;
}

// 產生不重複檔名 (若重複則自動加上編號)
function buildUniqueFileName(
  baseName: string,
  extension: string,
  existingNames: Set<string>,
) {
  let counter = 2;
  let candidate = extension ? `${baseName}${extension}` : baseName;

  while (existingNames.has(candidate)) {
    const numberedBase = `${baseName} (${counter})`;
    candidate = extension ? `${numberedBase}${extension}` : numberedBase;
    counter += 1;
  }

  return candidate;
}

function buildUniqueFileNameForConflict(
  fileName: string,
  existingNames: Set<string>,
) {
  const extension = extractExtension(fileName);
  const baseName = removeTrailingExtension(fileName, extension);
  return buildUniqueFileName(baseName, extension, existingNames);
}

// 驗證並正規化已儲存的 key。輸入有問題一律丟 R2ActionError，route 才會回 400 與可顯示的訊息。
function normalizeStoredKey(key: string) {
  const normalized = normalizePath(key);
  if (!normalized) throw new R2ActionError('項目路徑無效');
  if (isTrashPath(normalized)) throw new R2ActionError('垃圾桶路徑不能用於一般相簿操作');
  if (hasPeriodOnlyPathSegment(normalized)) throw new R2ActionError('項目路徑無效');
  return normalized;
}

function normalizeStoredPrefix(prefix: string) {
  const normalized = normalizePath(prefix);
  if (isTrashPath(normalized) || hasTrashSegment(normalized)) throw new R2ActionError('垃圾桶路徑不能用於一般相簿操作');
  if (hasPeriodOnlyPathSegment(normalized)) throw new R2ActionError('資料夾路徑無效');
  return normalized;
}

function normalizeNewName(value: string) {
  const normalized = sanitizeName(value);
  if (isTrashPath(normalized)) throw new R2ActionError('此名稱保留給垃圾桶使用');
  if (!normalized || isPeriodOnlyPathSegment(normalized)) throw new R2ActionError('名稱無效，請換一個名稱');
  return normalized;
}

// Workers Free 每次請求最多 1,000 次 R2 呼叫。搬一個物件要讀、寫各一次，另外還有列表、刪除來源與失敗時的回滾。
// 超過就會做到一半失敗，回滾也跟著失敗，留下孤兒副本，所以在第一次寫入前先擋。Workers Paid 可用環境變數調高。
const DEFAULT_FOLDER_OPERATION_OBJECTS = 450;

/** 同一個請求裡所有資料夾共用，一次選多個資料夾時合併計算。 */
type CopyBudget = { used: number };
const newCopyBudget = (): CopyBudget => ({ used: 0 });

function getFolderOperationObjectLimit(value = process.env.MAX_FOLDER_OPERATION_OBJECTS) {
  if (value === undefined || value === '') return DEFAULT_FOLDER_OPERATION_OBJECTS;
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1) throw new Error('MAX_FOLDER_OPERATION_OBJECTS must be a positive integer');
  return Number(value);
}

function chargeCopyBudget(objectCount: number, budget: CopyBudget = newCopyBudget()) {
  budget.used += objectCount;
  const limit = getFolderOperationObjectLimit();
  if (budget.used > limit) {
    throw new R2ActionError(`這次要搬移 ${budget.used} 個項目，超過單次上限 ${limit} 個。請分批選取，或先把大資料夾的內容分批移到別處。`);
  }
}

function isSameOrDescendantPath(path: string, ancestor: string) {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

// 不用 String.replace：資料夾名稱可含 `$`，會被當成取代樣式（`$$`、`$&`）而改寫目的地。
function swapKeyPrefix(key: string, sourcePrefix: string, targetPrefix: string) {
  // 列出的 key 不在來源前綴下時寧可中止，也不要切出錯的目的地再刪掉來源。
  if (!key.startsWith(sourcePrefix)) throw new Error("Listed key is outside the source folder");
  return targetPrefix + key.slice(sourcePrefix.length);
}

// 分批複製，任何一批只要有一個失敗，就嘗試刪除這批（含同批次裡其他已成功）以及
// 前面批次已成功複製的目的地物件，再往上拋出原本的錯誤；來源一律保留。
// 回滾只是盡力而為，刪除失敗會被忽略，目的地會留下部分副本：之後改名或移動到
// 同一位置會被「目的地已存在」的檢查回 409，解散則會把殘留副本當成既有檔名另外
// 編號，都需要手動清理。
// 用 allSettled 而非 all，確保回滾前一定等到同批次所有複製都真正結束，
// 不會漏掉跟失敗項目同時仍在進行、稍後才完成的複製。
async function copyObjectsInBatches(tasks: { sourceKey: string; targetKey: string }[]) {
  const completedTargetKeys: string[] = [];

  for (let offset = 0; offset < tasks.length; offset += COPY_CONCURRENCY) {
    const batch = tasks.slice(offset, offset + COPY_CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map(({ sourceKey, targetKey }) => copyObjectWithinBucket(sourceKey, targetKey)),
    );

    results.forEach((result, index) => {
      if (result.status === "fulfilled") completedTargetKeys.push(batch[index].targetKey);
    });

    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure) {
      if (completedTargetKeys.length > 0) {
        await deleteObjects(completedTargetKeys).catch(() => {
          // 回滾本身失敗也沒有更好的辦法，仍然把原本的複製錯誤往上拋出。
        });
      }
      throw failure.reason;
    }
  }
}

async function assertFolderDestinationAvailable(folderPath: string) {
  const [exactObjectExists, hasNestedObjects] = await Promise.all([
    objectExists(folderPath),
    prefixHasObjects(folderPath),
  ]);

  if (exactObjectExists || hasNestedObjects) {
    throw new R2ActionError("目的地已有同名資料夾或檔案，請選擇其他名稱或位置。", 409);
  }
}

// 同一層的檔名集合，另外記下同層的子資料夾名稱，讓呼叫端不必為了撞名檢查再列一次。
type ExistingNames = Set<string> & { folderNames?: Set<string> };

async function assertFileDestinationDoesNotConflictWithFolder(key: string, existingNames?: ExistingNames) {
  const conflicts = existingNames?.folderNames
    ? existingNames.folderNames.has(getBaseName(key))
    : await prefixHasObjects(key);
  if (conflicts) {
    throw new R2ActionError("目的地已有同名資料夾，請選擇其他名稱或位置。", 409);
  }
}

// 列出既有檔名集合（用於檢查衝突）
async function listExistingFileNames(
  prefix: string,
  options: { excludeKey?: string } = {},
) {
  const normalizedPrefix = normalizeStoredPrefix(prefix);
  const folderKey = buildFolderKey(normalizedPrefix);
  const { keys, folders } = await listDirectEntries(normalizedPrefix);
  const existingNames: ExistingNames = new Set<string>();
  existingNames.folderNames = new Set(folders.map(folder => getBaseName(folder)));

  for (const key of keys) {
    if (options.excludeKey && key === options.excludeKey) continue;
    if (key === folderKey || key.endsWith("/")) continue;

    const relative = folderKey ? key.slice(folderKey.length) : key;
    if (!relative || relative.includes("/")) continue;
    existingNames.add(relative);
  }


  return existingNames;
}
// 解散時只列出實際會寫入的資料夾：父層的直接子項，加上父層裡已存在、會收到內容的子資料夾。
// 不遞迴列出父層，根目錄的資料夾才不會為了檢查同名而掃過整個 bucket（含垃圾桶）。
// 子資料夾前綴只代表底下有物件，可能只是待解散的來源本身；標記是否已存在，
// 以該資料夾自己的列表裡有沒有標記物件為準。
async function listDissolveDestinations(parent: string, targetKeys: string[]) {
  const parentKey = buildFolderKey(parent);
  const existingNamesByFolder = new Map<string, Set<string>>();
  const existingKeys = new Set<string>();
  const addKeys = (keys: string[]) => {
    for (const key of keys) {
      if (isTrashPath(key)) continue;
      existingKeys.add(key);
      if (key.endsWith("/")) continue;
      const name = getBaseName(key);
      if (!name) continue;
      const folderPath = getParentPath(key);
      const names = existingNamesByFolder.get(folderPath) ?? new Set<string>();
      names.add(name);
      existingNamesByFolder.set(folderPath, names);
    }
  };

  // 只剩來源自己的標記（空資料夾在根目錄）時不會寫入任何東西，不必列表。
  if (!targetKeys.some(Boolean)) return { existingNamesByFolder, existingKeys };

  const parentEntries = await listDirectEntries(parent);
  addKeys(parentEntries.keys);
  const existingChildren = new Set(parentEntries.folders.filter(folder => !isTrashPath(folder)));

  const targetFolders = new Set<string>();
  for (const targetKey of targetKeys) {
    const folder = getParentPath(targetKey);
    if (!folder || folder === parent) continue;
    // 父層沒有這個子資料夾時，底下不會有既有檔名或標記，不必再列。
    const child = `${parentKey}${folder.slice(parentKey.length).split("/")[0]}`;
    if (existingChildren.has(child)) targetFolders.add(folder);
  }
  const listings = await Promise.all([...targetFolders].map(folder => listDirectEntries(folder)));
  for (const { keys } of listings) addKeys(keys);

  return { existingNamesByFolder, existingKeys };
}

// ── 上傳 / 建立 ──

// 驗證並清理單一上傳檔名，回傳清理後的檔名（不含時間戳記前綴）
function resolveUploadFileName(file: File) {
  const sanitizedFileName = normalizeNewName(file.name);

  if (sanitizedFileName.startsWith("..")) {
    throw new R2ActionError("檔案名稱包含無效路徑片段");
  }

  if (sanitizedFileName.length > MAX_FILE_NAME_LENGTH) {
    throw new R2ActionError(`檔案名稱最多 ${MAX_FILE_NAME_LENGTH} 個字元`);
  }

  return sanitizedFileName;
}

// 批次上傳檔案至 R2。
// 以時間戳與 UUID 區分同名檔案，先算好 key 再平行上傳。
export async function uploadFilesToR2(
  files: ValidatedUploadFile[],
  targetPrefix = "",
): Promise<UploadFilesResult> {
  const normalizedPrefix = normalizeStoredPrefix(targetPrefix);
  if (getDepth(normalizedPrefix) > MAX_FOLDER_DEPTH) {
    throw new R2ActionError("資料夾層數最多兩層，請選擇較淺的路徑");
  }

  const folderKey = buildFolderKey(normalizedPrefix);
  // 隨機識別碼讓每個 key 都不重複，不必列出資料夾或做衝突改名。
  const prepared = files.map(({ file, contentType, thumbnail }) => ({
    thumbnail,
    file,
    contentType,
    key: `${folderKey}${Date.now()}-${crypto.randomUUID()}-${resolveUploadFileName(file)}`,
  }));

  const results = await Promise.allSettled(
    prepared.map(async ({ file, contentType, key, thumbnail }) => {
      // 只使用 server 驗證過的 MIME，不能信任 client 宣告的 File.type。
      const id = thumbnail ? crypto.randomUUID() : undefined;
      try {
        if (thumbnail && id) await putObject(THUMB_PREFIX + id, thumbnail, thumbnail.type);
        await putObject(key, file, contentType, thumbnail && id
          ? { albumthumb: id, albumthumbsize: String(thumbnail.size) } : undefined);
        recordBytes(file.size + (thumbnail?.size ?? 0));
      } catch (error) {
        recordBytes();
        if (id) await deleteObjects([THUMB_PREFIX + id]).catch(() => {});
        throw error;
      }

      return {
        key,
        url: encodeKeyForUrl(key),
        ...(id ? { thumbnailUrl: encodeKeyForUrl(key) + '&thumb=1' } : {}),
        type: inferType(key, contentType),
        size: file.size,
        lastModified: new Date().toISOString(),
      } satisfies MediaFile;
    }),
  );

  const media: MediaFile[] = [];
  const failures: UploadFailure[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      media.push(result.value);
      return;
    }

    console.error("R2 upload failed", {
      key: prepared[index].key,
      error: result.reason instanceof Error ? result.reason.message : String(result.reason),
    });
    failures.push({
      name: prepared[index].file.name,
      error: "儲存檔案時失敗，請重試。",
    });
  });

  if (media.length > 0) clearUsageCache();
  return { media, failures };
}

// 建立空資料夾 (以 0-byte object 結尾 / 實作)
export async function createFolder(prefix: string, name: string) {
  const normalizedPrefix = normalizeStoredPrefix(prefix);
  const normalizedName = normalizeNewName(name);
  const folderPath = normalizedPrefix
    ? `${normalizedPrefix}/${normalizedName}`
    : normalizedName;
  const folderKey = buildFolderKey(folderPath);
  await assertFolderDestinationAvailable(folderPath);

  await putObject(folderKey, new Uint8Array());

  clearUsageCache();
  return { key: folderPath, name: normalizedName } satisfies FolderItem;
}

// ── 重新命名 ──

// 檔案重新命名與移動共用複製、確認、刪除來源的流程。
async function relocateFile(sourceKey: string, targetKey: string, existingNames?: ExistingNames): Promise<MediaFile> {
  let hasThumb = false;
  if (sourceKey !== targetKey) {
    await assertFileDestinationDoesNotConflictWithFolder(targetKey, existingNames);
    const copied = await copyObjectWithinBucket(sourceKey, targetKey);
    hasThumb = Boolean(thumbnailKey(copied.customMetadata));
    await deleteObjects([sourceKey]);
    clearUsageCache();
  }
  return {
    key: targetKey,
    url: encodeKeyForUrl(targetKey),
    ...(hasThumb ? { thumbnailUrl: encodeKeyForUrl(targetKey) + '&thumb=1' } : {}),
    type: inferType(targetKey),
  };
}

// 重新命名檔案
export async function renameFile(key: string, newName: string) {
  const normalizedKey = normalizeStoredKey(key);
  const parent = getParentPath(normalizedKey);
  const currentName = getBaseName(normalizedKey);
  const extension = extractExtension(currentName);
  const sanitizedNewName = normalizeNewName(newName);
  const baseName = removeTrailingExtension(sanitizedNewName, extension);
  const parentPrefix = normalizeStoredPrefix(parent);
  const existingNames = await listExistingFileNames(parentPrefix, { excludeKey: normalizedKey });

  // 保留上傳識別碼：key 的排序位置與上傳時間不變，大資料夾裡改名後的檔案不會跑到還沒載入的分頁。
  const uploadId = currentName.match(UPLOAD_ID_PREFIX)?.[0] ?? "";
  const finalName = buildUniqueFileName(uploadId + baseName, extension, existingNames);

  const newKey = parent ? `${parentPrefix}/${finalName}` : finalName;

  return relocateFile(normalizedKey, newKey, existingNames);
}

// 重新命名資料夾 (遞迴移動所有子項目)
export async function renameFolder(key: string, newName: string, budget?: CopyBudget) {
  const normalizedKey = normalizeStoredKey(key);
  const parent = getParentPath(normalizedKey);
  const parentPrefix = normalizeStoredPrefix(parent);
  const normalizedName = normalizeNewName(newName);
  const newFolderPath = parent
    ? `${parentPrefix}/${normalizedName}`
    : normalizedName;

  if (newFolderPath === normalizedKey) {
    return {
      key: newFolderPath,
      name: normalizedName,
    } satisfies FolderItem;
  }

  await assertFolderDestinationAvailable(newFolderPath);

  const sourcePrefix = buildFolderKey(normalizedKey);
  const targetPrefix = buildFolderKey(newFolderPath);
  const keys = await collectKeys(normalizedKey, { includePrefixObject: true });
  chargeCopyBudget(keys.length, budget);

  await copyObjectsInBatches(
    keys.map((sourceKey) => ({
      sourceKey,
      targetKey: swapKeyPrefix(sourceKey, sourcePrefix, targetPrefix),
    })),
  );

  await deleteObjects(keys);

  clearUsageCache();
  return {
    key: newFolderPath,
    name: normalizedName,
  } satisfies FolderItem;
}

// ── 移動 ──

// 移動檔案
export async function moveFile(key: string, targetPrefix: string, options: { existingNames?: Set<string> } = {}) {
  const normalizedKey = normalizeStoredKey(key);
  const filename = getBaseName(normalizedKey);
  if (!filename) throw new Error("Invalid file name");

  const safeTargetPrefix = normalizeStoredPrefix(targetPrefix);
  if (getParentPath(normalizedKey) === safeTargetPrefix) {
    return relocateFile(normalizedKey, normalizedKey);
  }
  const existingNames = options.existingNames ?? await listExistingFileNames(safeTargetPrefix, {
    excludeKey: normalizedKey,
  });
  const resolvedName = buildUniqueFileNameForConflict(filename, existingNames);
  const newKey = safeTargetPrefix
    ? `${safeTargetPrefix}/${resolvedName}`
    : resolvedName;

  const media = await relocateFile(normalizedKey, newKey, existingNames);
  existingNames.add(resolvedName);
  return media;
}

// 移動資料夾
export async function moveFolder(key: string, targetPrefix: string, budget?: CopyBudget) {
  const normalizedKey = normalizeStoredKey(key);
  const folderName = getBaseName(normalizedKey);
  if (!folderName) throw new Error("Invalid folder");

  const safeTargetPrefix = normalizeStoredPrefix(targetPrefix);
  const parent = getParentPath(normalizedKey);

  if (safeTargetPrefix === parent) {
    return {
      key: normalizedKey,
      name: folderName,
    } satisfies FolderItem;
  }

  if (isSameOrDescendantPath(safeTargetPrefix, normalizedKey)) {
    throw new R2ActionError("無法把資料夾移到自己或自己的子資料夾。");
  }

  const targetFolderPath = safeTargetPrefix
    ? `${safeTargetPrefix}/${folderName}`
    : folderName;
  // 巢狀的同名資料夾搬到根目錄就會變成真正的垃圾桶路徑。
  if (isTrashPath(targetFolderPath)) throw new R2ActionError('垃圾桶路徑不能用於一般相簿操作');
  await assertFolderDestinationAvailable(targetFolderPath);

  const sourcePrefix = buildFolderKey(normalizedKey);
  const targetPrefixKey = buildFolderKey(targetFolderPath);

  const keys = await collectKeys(normalizedKey, { includePrefixObject: true });
  chargeCopyBudget(keys.length, budget);
  const destinationKeys = keys.map(sourceKey => swapKeyPrefix(sourceKey, sourcePrefix, targetPrefixKey));
  if (getDepth(targetFolderPath) > MAX_FOLDER_DEPTH || destinationKeys.some(targetKey => getDepth(getParentPath(targetKey)) > MAX_FOLDER_DEPTH)) {
    throw new R2ActionError("移動後的子資料夾會超過兩層，請選擇較淺的目標位置。");
  }

  // 目的地已確認是空的，換前綴又是一對一，不會撞名，不必再列一次目的地。
  // 外部程式在這段空檔寫入時，由複製的目的地條件回 409 並回滾。
  await copyObjectsInBatches(keys.map((sourceKey, index) => ({ sourceKey, targetKey: destinationKeys[index] })));

  await deleteObjects(keys);

  clearUsageCache();
  return {
    key: targetFolderPath,
    name: folderName,
  } satisfies FolderItem;
}

// ── 批次 ──

// 解包資料夾：把整個子樹「上移一層」到父層（保留子資料夾結構、含重名自動編號），
// 再移除原本的資料夾與其標記。內容不會被刪除，較安全。
async function dissolveFolder(folderKey: string, budget: CopyBudget) {
  const normalizedKey = normalizeStoredKey(folderKey);
  const parent = getParentPath(normalizedKey);

  const sourcePrefix = buildFolderKey(normalizedKey); // 例如 "trip/"
  const targetPrefixKey = buildFolderKey(parent); // 父層 "" 或 "2024/"

  const keys = await collectKeys(normalizedKey, { includePrefixObject: true });
  chargeCopyBudget(keys.length, budget);
  if (keys.length === 0) return;

  // 把 "trip/..." 換成父層前綴："trip/sub/x.jpg" → "sub/x.jpg"（root）或 "2024/sub/x.jpg"
  const mappedKeys = keys.map(sourceKey => swapKeyPrefix(sourceKey, sourcePrefix, targetPrefixKey));
  // 內層若有叫 .family-album-trash 的資料夾，解散到根目錄會落進真正的垃圾桶命名空間。
  if (mappedKeys.some(mappedKey => isTrashPath(mappedKey))) {
    throw new R2ActionError('資料夾內含保留給垃圾桶使用的資料夾，無法解散。');
  }

  // 以目的地既有檔名為基準做衝突改名
  const { existingNamesByFolder, existingKeys } = await listDissolveDestinations(parent, mappedKeys);

  const copyTasks: { sourceKey: string; targetKey: string }[] = [];
  const retainedMarkerKeys = new Set<string>();
  for (const [index, sourceKey] of keys.entries()) {
    const mappedKey = mappedKeys[index];

    if (sourceKey.endsWith("/")) {
      if (!mappedKey) continue;
      // 既有標記只保留，不覆寫或加入回滾。子資料夾也可能映射回原資料夾，
      // 例如 trip/trip/ → trip/，來源清理時必須保留這個目的地。
      retainedMarkerKeys.add(mappedKey);
      if (!existingKeys.has(mappedKey)) copyTasks.push({ sourceKey, targetKey: mappedKey });
      continue;
    }

    const fileName = getBaseName(mappedKey);
    if (!fileName) continue;
    const targetFolder = getParentPath(mappedKey);
    const existingNames = existingNamesByFolder.get(targetFolder) ?? new Set<string>();
    const resolvedName = buildUniqueFileNameForConflict(fileName, existingNames);
    existingNames.add(resolvedName);
    existingNamesByFolder.set(targetFolder, existingNames);
    copyTasks.push({
      sourceKey,
      targetKey: targetFolder ? `${targetFolder}/${resolvedName}` : resolvedName,
    });
  }

  await copyObjectsInBatches(copyTasks);

  await deleteObjects(keys.filter(key => !retainedMarkerKeys.has(key)));
}

// 媒體移入垃圾桶；資料夾仍解包到上一層，不刪除內容。
export async function batchDelete(items: { key: string; isFolder: boolean }[]) {
  for (const item of items) normalizeStoredKey(item.key);
  // 解散資料夾也要列表、複製與刪除，和媒體合計每次最多 10 項，與前端分批一致。
  if (items.length > MAX_TRASH_ITEMS_PER_REQUEST) throw new R2ActionError(`每次最多刪除 ${MAX_TRASH_ITEMS_PER_REQUEST} 個項目，請分批操作`);
  const fileKeys = items.filter(item => !item.isFolder).map(item => normalizeStoredKey(item.key));
  // 保留天數設定無效時，在動到任何資料夾之前就失敗。
  if (fileKeys.length) getTrashRetentionDays();

  const budget = newCopyBudget();
  for (const item of items) {
    if (item.isFolder) await dissolveFolder(item.key, budget);
  }
  if (fileKeys.length) await trashFiles(fileKeys);

  clearUsageCache();
}

// 批次移動多個項目到同一個目標路徑（依序處理以避免並行檔名衝突競態）
export async function batchMove(
  items: { key: string; isFolder: boolean }[],
  targetPrefix: string,
) {
  if (items.length > MAX_MOVE_ITEMS_PER_REQUEST) {
    throw new R2ActionError(`每次最多移動 ${MAX_MOVE_ITEMS_PER_REQUEST} 個項目，請分批操作`);
  }
  const destination = normalizeStoredPrefix(targetPrefix);
  for (const item of items) normalizeStoredKey(item.key);
  let existingNames: ExistingNames | undefined;
  const budget = newCopyBudget();
  for (const item of items) {
    if (item.isFolder) {
      const moved = await moveFolder(item.key, destination, budget);
      // 檔案的目的地列表若已讀過，補上這次剛搬進來的資料夾名稱。
      existingNames?.folderNames?.add(moved.name);
    } else {
      existingNames ??= await listExistingFileNames(destination);
      await moveFile(item.key, destination, { existingNames });
    }
  }
  clearUsageCache();
}
