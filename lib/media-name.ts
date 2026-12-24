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

/** 多數瀏覽器無法顯示 HEIC，不要拿來當放大的主圖。 */
export const isHeic = (key: string) => /\.hei[cf]$/i.test(key);

// 較長的寫在前面，「video」才不會先被「VID」吃掉一半。
const CAMERA_WORDS = /FB_IMG|MVIMG|IMG|DSC[FN]?|video|VID|PXL|MVI|MOV|GOPR|WP|LINE(?:_ALBUM|_MOVIE)?|received|Screenshots?|Screen Recording|signal|image|photo/gi;
const NO_WORDS_LEFT = /^[\d\s_.()~-]*$/;
const RANDOM_NAME = /^(?=.*\d)[\da-f]{8}(?:-?[\da-f]{4}){3}-?[\da-f]{12}$/i;

/** 相機、通訊軟體或系統自動取的檔名對看照片的人沒有意義；自己取的名字才值得一直顯示在照片上。 */
export function isGeneratedName(name: string) {
  const base = name.replace(/\.[^.]+$/, '');
  return NO_WORDS_LEFT.test(base.replace(CAMERA_WORDS, '')) || RANDOM_NAME.test(base);
}
