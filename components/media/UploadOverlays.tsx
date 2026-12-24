'use client';

import { useMemo } from 'react';

import type { UploadIssues, UploadStatus } from './hooks/useDropUpload';
import { usePresence } from './hooks/usePresence';
import { AlertIcon, CheckIcon, CloseIcon, UploadIcon } from './icons';
import { Spinner } from './Dialog';

/** 從桌面拖檔案進來時的提示。 */
export function DropHint({ active, targetLabel }: { active: boolean; targetLabel: string }) {
  const { shown, closing } = usePresence(active ? targetLabel : null, 180);
  if (shown === null) return null;
  return (
    <div className={`pointer-events-none fixed inset-0 z-[65] bg-black/60 p-3 sm:p-5 ${closing ? 'animate-[fade-out_0.18s_ease-in_forwards]' : 'animate-fade-in'}`}>
      <div className="flex h-full flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-primary-300/80 px-6 text-center">
        <span className="flex size-16 animate-rise-in items-center justify-center rounded-2xl bg-primary-300 text-surface-950"><UploadIcon className="size-8" /></span>
        <div className="space-y-1">
          <p className="text-xl leading-8 font-medium text-surface-50">放開就會上傳到「{shown}」</p>
          <p className="text-sm leading-6 text-surface-300">JPEG 會自動縮小，其他格式保留原檔。</p>
        </div>
      </div>
    </div>
  );
}

const PHASE_TEXT = { preparing: '正在準備檔案', uploading: '正在上傳', finishing: '正在存進相簿' } as const;

/** 正在上傳時顯示進度，結束後才列出沒成功的檔案。 */
function useCardContent(status: UploadStatus | null, issues: UploadIssues) {
  return useMemo(() => (status || issues.items.length ? { status, issues } : null), [status, issues]);
}

/** 上傳時不擋住畫面，可以繼續看照片。沒有成功的檔案會列在這裡，看完再關。 */
export function UploadCard({ status, issues, onDismiss }: { status: UploadStatus | null; issues: UploadIssues; onDismiss: () => void }) {
  const { shown: view, closing } = usePresence(useCardContent(status, issues));
  if (!view) return null;
  const percent = view.status?.phase === 'finishing' ? 100 : view.status?.progress ?? null;

  return (
    <div className={`fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] z-[46] mx-auto max-w-96 rounded-2xl border border-hairline bg-surface-800 p-4 shadow-[0_16px_40px_rgb(0_0_0/0.55)] sm:right-6 sm:left-auto sm:mx-0 sm:w-88 xl:bottom-6 ${closing ? 'pointer-events-none animate-[pop-out_0.2s_ease-in_forwards]' : ''}`}>
      {view.status ? (
        <>
          <div className="flex items-center gap-3 text-sm font-medium text-surface-50">
            <span className="text-primary-300">{view.status.phase === 'finishing' ? <CheckIcon /> : <Spinner className="size-5" />}</span>
            <span className="min-w-0 flex-1 truncate">{PHASE_TEXT[view.status.phase]}，共 {view.status.count} 個檔案</span>
            {view.status.phase === 'uploading' && percent !== null ? <span className="text-surface-300 tabular-nums">{percent}%</span> : null}
          </div>
          <div role="progressbar" aria-label="上傳進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className={`h-full rounded-full bg-primary-300 transition-[width] duration-300 ${percent === null ? 'w-1/3 animate-pulse' : ''}`} style={percent === null ? undefined : { width: `${percent}%` }} />
          </div>
          <p className="mt-2.5 truncate text-xs leading-5 text-surface-400">存到「{view.status.prefix || '根目錄'}」</p>
          <p className="text-xs leading-5 text-surface-400">完成前請不要關閉這個頁面。</p>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2.5 text-sm font-medium text-surface-50">
            <AlertIcon className="size-5 shrink-0 text-[#f1a7a2]" />
            <span className="flex-1">{view.issues.rejected ? `整批都沒有上傳，${view.issues.items.length} 個檔案未通過檢查` : `${view.issues.items.length} 個檔案沒有上傳`}</span>
            <button type="button" className="icon-btn -my-2 -mr-2" onClick={onDismiss} aria-label="關閉上傳結果"><CloseIcon className="size-4" /></button>
          </div>
          <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs leading-5 text-surface-300">
            {view.issues.items.map((issue) => <li key={issue.id}><span className="break-all text-surface-100">{issue.name}</span>：{issue.error}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}
