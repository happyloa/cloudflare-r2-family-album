// 與伺服器端（lib/r2）共用同一份型別定義，避免前後端不一致。
export type { MediaFile, FolderItem, MediaListing as MediaResponse, UploadFailure } from '@/lib/r2';

export type MessageTone = 'info' | 'success' | 'error';
export type MediaTarget = { key: string; isFolder: boolean };
export type AuthorizedFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
