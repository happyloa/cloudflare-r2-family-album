'use client';

import type { MediaFile } from '@/lib/r2';
import { MAX_THUMB_BYTES, type UploadLimits } from '@/lib/upload/constants';
import { trimSlashes } from '@/lib/path';

/**
 * 上傳相關的前端共用邏輯
 * 同時供工具列選檔上傳與拖曳到頁面上傳使用，避免重複實作壓縮與 XHR 流程。
 */

// Safari／iOS 的 canvas 不能輸出 WebP。第一次發現後記下來，後面的檔案不必每張先白編一次 PNG。
let canEncodeWebp = true;

// 針對 JPEG 使用 canvas 降解析度後輸出 WebP，瀏覽器不支援 WebP 編碼時改用 JPEG
async function compressImage(file: File): Promise<File> {
  let image: ImageBitmap | undefined;
  let usedCanvas: HTMLCanvasElement | undefined;
  try {
    // imageOrientation: 'from-image' 確保套用 EXIF 旋轉，避免手機照片被轉向
    image = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });

    const canvas = document.createElement('canvas');
    usedCanvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error();

    const maxWidth = 1920;
    const maxHeight = 1920;
    const ratio = Math.min(1, maxWidth / image.width, maxHeight / image.height);
    const targetWidth = Math.max(1, Math.round(image.width * ratio));
    const targetHeight = Math.max(1, Math.round(image.height * ratio));

    canvas.width = targetWidth;
    canvas.height = targetHeight;
    context.drawImage(image, 0, 0, targetWidth, targetHeight);

    const encode = (type: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    // Safari／iOS 不支援 canvas 輸出 WebP，會改回傳 PNG；不能把 PNG 標成 WebP，否則伺服器會整批拒收。
    let blob = canEncodeWebp ? await encode('image/webp', 0.82) : null;
    if (blob && blob.type !== 'image/webp') canEncodeWebp = false;
    if (blob?.type !== 'image/webp') blob = await encode('image/jpeg', 0.85);

    if (!blob || (blob.type !== 'image/webp' && blob.type !== 'image/jpeg')) throw new Error();

    const compressedName = blob.type === 'image/webp' ? file.name.replace(/\.[^.]+$/, '.webp') : file.name;
    return new File([blob], compressedName, { type: blob.type });
  } catch {
    throw new UploadRequestError(`「${file.name}」無法移除拍攝資訊，已取消這批上傳。請移除這個檔案，或轉檔後再試。`);
  } finally {
    image?.close();
    // Safari 對 canvas 總記憶體有上限，用完把尺寸歸零才會立刻釋放。
    if (usedCanvas) usedCanvas.width = usedCanvas.height = 0;
  }
}

// 根據媒體型態決定處理方式：圖片壓縮，影片維持原始品質
async function compressMedia(file: File): Promise<File> {
  // 只壓縮 JPEG，保留 GIF、WebP、APNG、AVIF 等格式可能包含的動畫。
  if (file.type.toLowerCase() === 'image/jpeg') return compressImage(file);
  return file;
}

// 不重新編碼動畫、影片或 HEIF。對可能保留拍攝資訊的檔案，在上傳前提醒。
export async function needsLocationWarning(files: File[]) {
  for (const file of files) {
    if (/^image\/jpeg$/i.test(file.type)) continue;
    if (/^(video\/|image\/(?:heic|heif|avif))/i.test(file.type)) return true;
    const header = new TextDecoder().decode(await file.slice(0, 256 * 1024).arrayBuffer());
    if (/Exif|GPSLatitude|GPSLongitude|com.apple.quicktime.location/i.test(header)) return true;
  }
  return false;
}

const thumbnails = new WeakMap<File, Blob>();

async function makeThumbnail(file: File) {
  if (!file.type.startsWith('image/') || file.size < 32 * 1024) return;
  let image: ImageBitmap | undefined;
  const canvas = document.createElement('canvas');
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const encode = (type: string, quality: number) =>
      new Promise<Blob | null>(done => canvas.toBlob(done, type, quality));
    for (const [edge, quality] of [[480, 0.72], [320, 0.62], [200, 0.52]]) {
      const ratio = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      let blob = canEncodeWebp ? await encode('image/webp', quality) : null;
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg', quality);
      if (blob && ['image/webp', 'image/jpeg'].includes(blob.type) && blob.size < file.size && blob.size <= MAX_THUMB_BYTES) {
        thumbnails.set(file, blob);
        break;
      }
    }
  } catch {
    // 無法解碼的圖片仍可用原檔預覽。
  } finally {
    image?.close();
    canvas.width = canvas.height = 0;
  }
}

export function uploadBytes(file: File) {
  return file.size + (thumbnails.get(file)?.size ?? 0);
}

/** 上傳前先在瀏覽器壓縮；伺服器檢查的是實際收到的大小，呼叫端要用回傳的檔案做大小檢查。 */
export async function prepareUploadFiles(files: File[]): Promise<File[]> {
  const prepared: File[] = [];
  for (const file of files) {
    const media = await compressMedia(file);
    await makeThumbnail(media);
    prepared.push(media);
  }
  return prepared;
}

/** XHR 層級的失敗（連線中斷、逾時、被中止），訊息可以直接顯示給使用者。 */
export class UploadRequestError extends Error {}

type UploadOptions = {
  files: File[];
  path: string;
  adminToken?: string;
  onProgress?: (percent: number | null) => void;
  onUnauthorized?: () => void;
};

/** The subset that the upload endpoint has explicitly confirmed. */
export type UploadResult = {
  ok: boolean;
  status: number;
  media: MediaFile[];
  failures: UploadFailure[];
  hasMediaResult: boolean;
  /** 伺服器驗證未通過、整批拒收時列出的檔案與原因。 */
  details: UploadFailure[];
  error?: string;
};

export type UploadFailure = {
  name: string;
  error: string;
};

function isMediaFile(value: unknown): value is MediaFile {
  if (!value || typeof value !== 'object') return false;
  const media = value as Record<string, unknown>;
  return (
    typeof media.key === 'string' &&
    typeof media.url === 'string' &&
    (media.type === 'image' || media.type === 'video')
  );
}

function isUploadFailure(value: unknown): value is UploadFailure {
  if (!value || typeof value !== 'object') return false;
  const failure = value as Record<string, unknown>;
  return typeof failure.name === 'string' && typeof failure.error === 'string';
}

function isUploadLimits(value: unknown): value is UploadLimits {
  if (!value || typeof value !== 'object') return false;
  const limits = value as Record<string, unknown>;
  return (
    typeof limits.maxFileCount === 'number' &&
    typeof limits.maxTotalSizeMB === 'number' &&
    typeof limits.maxImageSizeMB === 'number' &&
    typeof limits.maxVideoSizeMB === 'number'
  );
}

/** 讀取目前 Worker runtime 實際套用的上傳限制，不能從 client bundle 的 process.env 推測。 */
export async function fetchUploadLimits(adminToken: string, onUnauthorized?: () => void): Promise<UploadLimits> {
  const response = await fetch('/api/upload', {
    headers: { 'x-admin-token': adminToken },
    cache: 'no-store',
  });
  const payload: unknown = await response.json().catch(() => null);
  const limits = payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>).limits
    : null;

  if (!response.ok || !isUploadLimits(limits)) {
    if (response.status === 401) {
      onUnauthorized?.();
      throw new UploadRequestError('管理模式已逾時，請重新輸入密碼後再試一次。');
    }
    throw new UploadRequestError('無法取得目前上傳限制，請稍後再試。');
  }
  return limits;
}

function parseUploadResult(request: XMLHttpRequest): UploadResult {
  const ok = request.status >= 200 && request.status < 300;
  const fallback: UploadResult = {
    ok,
    status: request.status,
    media: [],
    failures: [],
    hasMediaResult: false,
    details: []
  };

  if (!request.responseText) return fallback;

  try {
    const payload: unknown = JSON.parse(request.responseText);
    if (!payload || typeof payload !== 'object') return fallback;

    const body = payload as Record<string, unknown>;
    const media = body.media;
    const failures = body.failures;
    // 驗證失敗時伺服器以 { name, reason } 列出檔案
    const details = Array.isArray(body.details)
      ? body.details.flatMap((detail: unknown) => {
          const item = detail as Record<string, unknown> | null;
          return item && typeof item.name === 'string' && typeof item.reason === 'string'
            ? [{ name: item.name, error: item.reason }]
            : [];
        })
      : [];
    const hasMediaResult = Array.isArray(media) && media.every(isMediaFile);
    return {
      ...fallback,
      media: hasMediaResult ? media : [],
      failures: Array.isArray(failures) ? failures.filter(isUploadFailure) : [],
      hasMediaResult,
      details,
      error: typeof body.error === 'string' ? body.error : undefined
    };
  } catch {
    return fallback;
  }
}

/**
 * 上傳一批檔案到 /api/upload；檔案應先經過 prepareUploadFiles 壓縮。
 * onProgress 會回報 0~100；無法計算進度時回報 null。
 */
export async function uploadFiles({
  files,
  path,
  adminToken,
  onProgress,
  onUnauthorized,
}: UploadOptions): Promise<UploadResult> {
  const safePath = trimSlashes(path.trim());

  const formData = new FormData();
  files.forEach((mediaFile, index) => {
    formData.append('files', mediaFile);
    const thumbnail = thumbnails.get(mediaFile);
    if (thumbnail) formData.append('thumb-' + index, thumbnail, 'thumbnail');
  });
  formData.append('path', safePath);

  return new Promise<UploadResult>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/upload');
    request.timeout = 5 * 60 * 1000;

    if (adminToken) {
      request.setRequestHeader('x-admin-token', adminToken);
    }

    request.upload.onprogress = (event) => {
      if (!event.lengthComputable) {
        onProgress?.(null);
        return;
      }
      onProgress?.(Math.round((event.loaded / event.total) * 100));
    };

    request.onload = () => {
      if (request.status === 401) onUnauthorized?.();
      resolve(parseUploadResult(request));
    };

    request.onerror = () => reject(new UploadRequestError('上傳時發生錯誤'));
    request.onabort = () => reject(new UploadRequestError('上傳已被中止'));
    request.ontimeout = () => reject(new UploadRequestError('上傳逾時，請檢查連線後再試。'));

    request.send(formData);
  });
}
