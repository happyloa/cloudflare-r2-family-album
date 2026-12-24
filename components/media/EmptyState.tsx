'use client';

import { ImageIcon, UploadIcon } from './icons';

export function EmptyState({ atMaxDepth = false, onUpload }: {
  atMaxDepth?: boolean;
  /** 管理模式下可以直接從這裡上傳。 */
  onUpload?: () => void;
}) {
  return (
    <div className="flex animate-rise-in flex-col items-center gap-5 px-6 py-16 text-center sm:py-24">
      <div className="relative size-24" aria-hidden>
        <span className="album-sheet album-sheet-2" />
        <span className="album-sheet album-sheet-1" />
        <span className="album-cover flex items-center justify-center text-surface-500"><ImageIcon className="size-9" /></span>
      </div>
      <div className="space-y-1">
        <p className="text-lg leading-8 font-medium text-surface-50">{atMaxDepth ? '目前沒有媒體' : '目前沒有媒體或資料夾'}</p>
        <p className="text-sm leading-6 text-surface-400">
          {onUpload ? '選擇檔案，或直接把照片拖到這個畫面。' : atMaxDepth ? '管理模式下可上傳檔案。' : '管理模式下可建立資料夾或上傳檔案。'}
        </p>
      </div>
      {onUpload ? <button type="button" className="btn btn-primary" onClick={onUpload}><UploadIcon className="size-4" />選擇檔案</button> : null}
    </div>
  );
}
