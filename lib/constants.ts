// 前後端共用的資料夾、檔名與批次規則常數（server 端 lib/r2、API route 與前端元件都會用到）

export const MAX_FOLDER_DEPTH = 2;
export const MAX_FOLDER_NAME_LENGTH = 30;
export const MAX_FILE_NAME_LENGTH = 255;
export const MAX_BATCH_ITEMS = 200;
export const MAX_MOVE_ITEMS_PER_REQUEST = 10;
// 移動與刪除會逐項列表、讀出、寫入與刪除，每次請求的 R2 binding 呼叫要留在 Workers Free 的 1,000 次上限內。
// 這個項數上限只對檔案足夠；資料夾另外以底下的物件數計，見 lib/r2/mutations.ts 的 chargeCopyBudget。
export const MAX_TRASH_ITEMS_PER_REQUEST = 10;

// 貯體容量上限（純前端顯示用：上傳前的超額提示、容量條）。
export const BUCKET_LIMIT_BYTES = 10 * 1000 * 1000 * 1000; // 10GB，與 UsageMeter 的十進位顯示一致
export const BUCKET_LIMIT_LABEL = `${BUCKET_LIMIT_BYTES / 1e9} GB`;
