export const MAX_THUMB_BYTES = 40 * 1024;
const MAX_FILE_COUNT = 20;

// multipart 會由 Worker 解析為 FormData。把單批次上限保留在記憶體上限的明顯安全距離內；
// 需要更大的影片時，應改採具備 resumable 支援的直傳／multipart R2 架構。
export const WORKER_MAX_UPLOAD_SIZE_MB = 32;

const DEFAULT_MAX_IMAGE_SIZE_MB = 10;
const DEFAULT_MAX_VIDEO_SIZE_MB = WORKER_MAX_UPLOAD_SIZE_MB;

const ALLOWED_MEDIA_MIME_TYPES = [
  'image/avif',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const;

export type AllowedMediaMime = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];
type MediaKind = 'image' | 'video';

export type UploadLimits = {
  maxFileCount: number;
  maxTotalSizeMB: number;
  maxImageSizeMB: number;
  maxVideoSizeMB: number;
};

export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxFileCount: MAX_FILE_COUNT,
  maxTotalSizeMB: WORKER_MAX_UPLOAD_SIZE_MB,
  maxImageSizeMB: DEFAULT_MAX_IMAGE_SIZE_MB,
  maxVideoSizeMB: DEFAULT_MAX_VIDEO_SIZE_MB,
};

// 選檔時不列 HEIC：iOS 會依 accept 把照片轉成 JPEG，其他家人的瀏覽器才看得到，也會走壓縮與移除拍攝資訊的流程。
// 伺服器與拖曳上傳仍接受 HEIC 原檔。
export const UPLOAD_INPUT_ACCEPT = ALLOWED_MEDIA_MIME_TYPES.filter((type) => type !== 'image/heic' && type !== 'image/heif').join(',');

export function isAllowedMediaMime(value: string | undefined): value is AllowedMediaMime {
  return Boolean(
    value &&
      (ALLOWED_MEDIA_MIME_TYPES as readonly string[]).includes(value.toLowerCase()),
  );
}

function getMediaKind(value: AllowedMediaMime): MediaKind {
  return value.startsWith('video/') ? 'video' : 'image';
}

export function getSizeLimitByMime(
  value: string | undefined,
  limits: UploadLimits = DEFAULT_UPLOAD_LIMITS,
) {
  if (!isAllowedMediaMime(value)) return null;
  const limitMB = getMediaKind(value) === 'image'
    ? limits.maxImageSizeMB
    : limits.maxVideoSizeMB;
  return limitMB * 1024 * 1024;
}
