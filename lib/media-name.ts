import { getBaseName } from './path';

/** 上傳時加在檔名前、用於避免同名覆蓋的識別碼（13 位上傳時間，加上可選的 UUID）。 */
export const UPLOAD_ID_PREFIX = /^\d{13}-(?:[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}-)?/i;

/**
 * 從上傳識別碼取回上傳時間。移動、改名與還原都會重寫物件，R2 的 uploaded 會變成操作當下；
 * 沒有識別碼的檔案回傳 undefined，由呼叫端改用 R2 的時間。
 */
export function getUploadTime(key: string) {
  const name = getBaseName(key);
  return UPLOAD_ID_PREFIX.test(name) ? new Date(Number(name.slice(0, 13))).toISOString() : undefined;
}

/** 顯示原始檔名，隱藏上傳時用於避免同名覆蓋的識別碼。 */
export function getMediaName(key: string) {
  return getBaseName(key).replace(UPLOAD_ID_PREFIX, '');
}
