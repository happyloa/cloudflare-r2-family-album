'use client';

import type { MediaFile, UploadFailure } from '@/lib/r2';
import { DEFAULT_UPLOAD_LIMITS, MAX_THUMB_BYTES, type UploadLimits } from '@/lib/upload/constants';

/**
 * 上傳相關的前端共用邏輯
 * 同時供工具列選檔上傳與拖曳到頁面上傳使用，避免重複實作壓縮與 XHR 流程。
 */

// Safari／iOS 的 canvas 不能輸出 WebP。第一次發現後記下來，後面的檔案不必每張先白編一次 PNG。
let canEncodeWebp = true;

// 優先輸出 WebP，瀏覽器不支援時改用 JPEG。不支援的瀏覽器會改回傳 PNG；
// 不能把 PNG 標成 WebP，否則伺服器會整批拒收。
async function encodeCanvas(canvas: HTMLCanvasElement, webpQuality: number, jpegQuality = webpQuality) {
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (canEncodeWebp) {
    const webp = await encode('image/webp', webpQuality);
    if (webp?.type === 'image/webp') return webp;
    if (webp) canEncodeWebp = false;
  }
  const jpeg = await encode('image/jpeg', jpegQuality);
  return jpeg?.type === 'image/jpeg' ? jpeg : null;
}

// 等比縮到邊長上限以內再畫進 canvas，不放大
function drawScaled(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, image: ImageBitmap, maxEdge: number) {
  const ratio = Math.min(1, maxEdge / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
}

// 用 canvas 縮小 JPEG 並重新編碼，拍攝資訊也會一併移除
async function compressImage(file: File): Promise<File> {
  let image: ImageBitmap | undefined;
  const canvas = document.createElement('canvas');
  try {
    // imageOrientation: 'from-image' 確保套用 EXIF 旋轉，避免手機照片被轉向
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const context = canvas.getContext('2d');
    if (!context) throw new Error();
    drawScaled(canvas, context, image, 1920);

    const blob = await encodeCanvas(canvas, 0.82, 0.85);
    if (!blob) throw new Error();

    const compressedName = blob.type === 'image/webp' ? file.name.replace(/\.[^.]+$/, '.webp') : file.name;
    return new File([blob], compressedName, { type: blob.type });
  } catch {
    throw new UploadRequestError(`「${file.name}」無法移除拍攝資訊，已取消這批上傳。請移除這個檔案，或轉檔後再試。`);
  } finally {
    image?.close();
    // Safari 對 canvas 總記憶體有上限，用完把尺寸歸零才會立刻釋放。
    canvas.width = canvas.height = 0;
  }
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
    for (const [edge, quality] of [[480, 0.72], [320, 0.62], [200, 0.52]]) {
      drawScaled(canvas, ctx, image, edge);
      const blob = await encodeCanvas(canvas, quality);
      if (blob && blob.size < file.size && blob.size <= MAX_THUMB_BYTES) {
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
    // 只壓縮 JPEG，保留 GIF、WebP、APNG、AVIF 等格式可能包含的動畫；影片維持原始品質。
    const media = file.type.toLowerCase() === 'image/jpeg' ? await compressImage(file) : file;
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
  /** 伺服器驗證未通過、整批拒收時列出的檔案與原因。 */
  details: UploadFailure[];
  error?: string;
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
  return Object.keys(DEFAULT_UPLOAD_LIMITS).every((key) => typeof limits[key] === 'number');
}

/** 讀取目前 Worker runtime 實際套用的上傳限制，不能從 client bundle 的 process.env 推測。 */
export async function fetchUploadLimits(adminToken: string, onUnauthorized?: () => void): Promise<UploadLimits> {
  const response = await fetch('/api/upload', {
    headers: { 'x-admin-token': adminToken },
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null) as { limits?: unknown } | null;
  const limits = payload?.limits;

  if (response.status === 401) {
    onUnauthorized?.();
    throw new UploadRequestError('管理模式已逾時，請重新輸入密碼後再試一次。');
  }
  if (!response.ok || !isUploadLimits(limits)) {
    throw new UploadRequestError('無法取得目前上傳限制，請稍後再試。');
  }
  return limits;
}

function parseUploadResult(request: XMLHttpRequest): UploadResult {
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(request.responseText) ?? {};
  } catch {
    // 空的或不是 JSON 的回應，當成沒有任何欄位。
  }

  const { media, failures, details, error } = body;
  return {
    ok: request.status >= 200 && request.status < 300,
    status: request.status,
    media: Array.isArray(media) && media.every(isMediaFile) ? media : [],
    failures: Array.isArray(failures) ? failures.filter(isUploadFailure) : [],
    // 驗證失敗時伺服器以 { name, reason } 列出檔案
    details: Array.isArray(details)
      ? details.flatMap((detail: unknown) => {
          const item = detail as Record<string, unknown> | null;
          return item && typeof item.name === 'string' && typeof item.reason === 'string'
            ? [{ name: item.name, error: item.reason }]
            : [];
        })
      : [],
    error: typeof error === 'string' ? error : undefined
  };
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
  const formData = new FormData();
  files.forEach((mediaFile, index) => {
    formData.append('files', mediaFile);
    const thumbnail = thumbnails.get(mediaFile);
    if (thumbnail) formData.append('thumb-' + index, thumbnail, 'thumbnail');
  });
  formData.append('path', path);

  return new Promise<UploadResult>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/upload');
    request.timeout = 5 * 60 * 1000;

    if (adminToken) {
      request.setRequestHeader('x-admin-token', adminToken);
    }

    request.upload.onprogress = (event) => {
      onProgress?.(event.lengthComputable ? Math.round((event.loaded / event.total) * 100) : null);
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
