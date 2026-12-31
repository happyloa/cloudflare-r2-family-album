'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { TrashMedia } from '@/lib/r2/trash';
import { MAX_BATCH_ITEMS, MAX_TRASH_ITEMS_PER_REQUEST } from '@/lib/constants';
import { getMediaName } from '@/lib/media-name';
import { getParentPath } from '@/lib/path';
import { Dialog, Spinner } from './Dialog';
import type { ConfirmFn } from './hooks/useDialogs';
import type { PreviewState } from './hooks/useMediaPreview';
import { usePresence } from './hooks/usePresence';
import { CloseIcon, RefreshIcon, RestoreIcon, TrashIcon } from './icons';
import { mergeItemsByKey } from './listing';
import { MediaThumbnail } from './MediaThumbnail';
import { ROOT_LABEL } from './constants';
import { MediaPreviewModal } from './MediaPreviewModal';
import { jsonRequest } from './request';
import type { AuthorizedFetch, MediaFile } from './types';

type ListingResponse = { error?: string; files: TrashMedia[]; nextCursor: string | null; retentionDays: number };
type ActionResponse = { error?: string; completedKeys: string[]; failures: { key: string; error: string }[] };

// 只顯示伺服器以 JSON 回傳的錯誤文字；HTML 錯誤頁、格式不符與連線例外一律改用固定中文訊息。
class TrashRequestError extends Error {}

async function readTrashResponse<T extends { error?: string }>(response: Response, isValid: (data: T) => boolean, fallback: string) {
  const data = await response.json().catch(() => null) as T | null;
  if (response.ok && data && isValid(data)) return data;
  throw new TrashRequestError(typeof data?.error === 'string' && data.error ? data.error : fallback);
}

export function TrashPanel({ open, revision, authorizedFetch, preview, onPreview, onClosePreview, onClose, onChanged, confirm }: {
  open: boolean;
  revision: number;
  authorizedFetch: AuthorizedFetch;
  /** 垃圾桶媒體的預覽，與相簿共用同一組狀態，返回鍵才會先關閉預覽。相簿的預覽開著時為 null。 */
  preview: PreviewState | null;
  onPreview: (media: MediaFile, trigger: HTMLElement) => void;
  onClosePreview: () => void;
  onClose: () => void;
  /** 參數是有變動的原位置資料夾。 */
  onChanged: (prefixes: string[]) => void;
  confirm: ConfirmFn;
}) {
  const [files, setFiles] = useState<TrashMedia[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState(15);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [now, setNow] = useState(Date.now());
  const requestRef = useRef<AbortController | null>(null);
  const { shown, closing } = usePresence(open || null);
  const titleId = useId();
  const descriptionId = useId();
  const orderedFiles = useMemo(() => [...files].sort((a, b) => b.trashedAt.localeCompare(a.trashedAt)), [files]);

  const load = useCallback(async (nextCursor?: string) => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLoading(true);
    setLoadError('');
    try {
      const response = await authorizedFetch(`/api/trash${nextCursor ? `?cursor=${encodeURIComponent(nextCursor)}` : ''}`, { signal: request.signal });
      const data = await readTrashResponse<ListingResponse>(response, value => Array.isArray(value.files), '無法載入垃圾桶，請重新整理後重試。');
      if (request.signal.aborted) return;
      setFiles(previous => mergeItemsByKey(nextCursor ? previous : [], data.files));
      setCursor(data.nextCursor ?? null);
      setRetentionDays(data.retentionDays);
      setNow(Date.now());
    } catch (error) {
      if (!request.signal.aborted) setLoadError(error instanceof TrashRequestError ? error.message : '無法連線到伺服器，請重新整理後重試。');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [authorizedFetch]);

  useEffect(() => {
    if (!open) return;
    void load();
    return () => requestRef.current?.abort();
  }, [open, revision, load]);
  useEffect(() => {
    if (!open) return;
    setSelected(new Set()); setActionMessage('');
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [open]);
  useEffect(() => {
    const visible = new Set(files.map(file => file.key));
    setSelected(previous => new Set([...previous].filter(key => visible.has(key))));
  }, [files]);

  const actOnSelection = async (action: 'restore' | 'delete') => {
    if (!selected.size || working) return;
    const keys = [...selected];
    if (action === 'delete' && !await confirm({ title: '永久刪除', message: `永久刪除 ${keys.length} 個媒體？這個操作無法復原。`, confirmLabel: '永久刪除', danger: true })) return;
    setWorking(true); setActionMessage('');
    try {
      const completedKeys: string[] = [];
      const failures: ActionResponse['failures'] = [];
      for (let offset = 0; offset < keys.length; offset += MAX_TRASH_ITEMS_PER_REQUEST) {
        const response = await authorizedFetch('/api/trash', jsonRequest('POST', { action, keys: keys.slice(offset, offset + MAX_TRASH_ITEMS_PER_REQUEST) }));
        const data = await readTrashResponse<ActionResponse>(response, value => Array.isArray(value.completedKeys) && Array.isArray(value.failures), '操作失敗，請重新整理後確認結果');
        completedKeys.push(...data.completedKeys); failures.push(...data.failures);
      }
      const message = failures.length ? `${completedKeys.length} 個完成，${failures.length} 個未完成：${failures[0].error}` : `已${action === 'restore' ? '還原' : '永久刪除'} ${completedKeys.length} 個媒體`;
      setActionMessage(message);
    } catch (error) {
      setActionMessage(error instanceof TrashRequestError ? error.message : '連線中斷，部分項目可能已完成，請重新整理後確認結果');
    } finally {
      // 連線中斷也可能已有項目完成，相簿、容量與垃圾桶都須重新核對。
      setWorking(false);
      const touched = files.filter((file) => keys.includes(file.key)).map((file) => getParentPath(file.originalKey));
      onChanged([...new Set(touched)]);
    }
  };

  if (!shown || typeof document === 'undefined') return null;
  const allSelected = selected.size === Math.min(files.length, MAX_BATCH_ITEMS) && selected.size > 0;
  const date = (value: string) => new Date(value).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

  return createPortal(
    <>
      <Dialog closing={closing} busy={working} size="xl" zIndex={60} labelledBy={titleId} describedBy={descriptionId} onClose={onClose}>
        <header className="flex shrink-0 items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 id={titleId} className="text-xl leading-8 font-medium text-surface-50">垃圾桶</h2>
            <p id={descriptionId} className="text-sm leading-6 text-surface-400">新移入的媒體保留 {retentionDays} 天，到期後由每小時排程清理。</p>
          </div>
          <div className="-mt-1 -mr-1.5 flex shrink-0">
            <button type="button" disabled={loading || working} onClick={() => { setActionMessage(''); void load(); }} className="icon-btn" aria-label="重新整理垃圾桶" title="重新整理"><RefreshIcon className={`size-[1.125rem] ${loading ? 'animate-spin' : ''}`} /></button>
            <button type="button" disabled={working} onClick={onClose} className="icon-btn" aria-label="關閉垃圾桶" title="關閉"><CloseIcon className="size-6" /></button>
          </div>
        </header>
        <div className="-mx-(--dialog-pad) flex shrink-0 flex-wrap items-center gap-1 border-y border-hairline px-(--dialog-pad) py-2">
          <button type="button" disabled={loading || working || !files.length} onClick={() => setSelected(allSelected ? new Set() : new Set(orderedFiles.slice(0, MAX_BATCH_ITEMS).map(file => file.key)))} className="btn px-3! text-surface-200 hover:bg-white/8 disabled:bg-transparent">{allSelected ? '取消全選' : files.length > MAX_BATCH_ITEMS ? `選取前 ${MAX_BATCH_ITEMS} 項` : '全選'}</button>
          <span className="mr-auto text-[13px] text-surface-400 tabular-nums" aria-live="polite">已選取 {selected.size} 項</span>
          <button type="button" disabled={!selected.size || loading || working} onClick={() => void actOnSelection('restore')} className="btn btn-primary px-3.5!">{working ? <Spinner /> : <RestoreIcon className="size-4" />}還原</button>
          <button type="button" disabled={!selected.size || loading || working} onClick={() => void actOnSelection('delete')} className="btn px-3! text-[#f1a7a2] hover:bg-[#e0645c]/18"><TrashIcon className="size-4" />永久刪除</button>
        </div>
        <div className="-m-(--dialog-pad) min-h-[min(20rem,50dvh)] space-y-5 overflow-y-auto overscroll-contain p-(--dialog-pad)">
          {actionMessage ? <p role="status" className="rounded-[10px] bg-white/6 px-4 py-3 text-sm leading-6 break-words text-surface-100">{actionMessage}</p> : null}
          {loadError ? <p role="alert" className="rounded-[10px] bg-[#e0645c]/12 px-4 py-3 text-sm leading-6 text-[#f6c4c0]">{loadError}</p> : null}
          {loading && !files.length ? <p role="status" className="py-16 text-center text-sm text-surface-400">正在載入垃圾桶…</p> : !files.length && !loadError && !cursor ? (
            <p className="flex animate-fade-in flex-col items-center gap-3 py-16 text-center text-sm text-surface-400"><TrashIcon className="size-9 text-surface-500" />垃圾桶是空的</p>
          ) : null}
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
            {orderedFiles.map(file => {
              const name = getMediaName(file.originalKey);
              const location = getParentPath(file.originalKey) || ROOT_LABEL;
              const remaining = Date.parse(file.expiresAt) - now;
              const days = Math.ceil(remaining / 86_400_000);
              return (
                <article key={file.key} className="min-w-0 animate-fade-in">
                  <div className="tile rounded-md" data-selected={selected.has(file.key) || undefined}>
                    <button type="button" data-media-key={file.key} onClick={event => onPreview(file, event.currentTarget)} className="tile-open" aria-label={`預覽垃圾桶媒體 ${name}`}>
                      <div className="h-full w-full overflow-hidden"><MediaThumbnail media={file} /></div>
                    </button>
                  </div>
                  <label className="mt-1.5 flex min-h-11 min-w-0 items-center gap-2.5 text-sm text-surface-100 has-[:disabled]:cursor-not-allowed">
                    <input type="checkbox" checked={selected.has(file.key)} disabled={working || (!selected.has(file.key) && selected.size >= MAX_BATCH_ITEMS)} onChange={event => setSelected(previous => { const next = new Set(previous); if (event.target.checked) next.add(file.key); else next.delete(file.key); return next; })} aria-label={`選取垃圾桶媒體 ${name}`} className="size-[1.125rem] shrink-0 accent-primary-300" />
                    <span className="truncate" title={name}>{name}</span>
                  </label>
                  <p className="line-clamp-2 text-xs leading-5 break-all text-surface-400" title={location}>原位置：{location}</p>
                  <p className={`text-xs leading-5 tabular-nums ${days <= 3 ? 'text-[#f1a7a2]' : 'text-surface-300'}`} title={`移入：${date(file.trashedAt)}\n到期：${date(file.expiresAt)}`}>
                    {remaining <= 0 ? '已到期，等待清理' : days <= 1 ? `到期：${date(file.expiresAt)}` : `還有 ${days} 天到期`}
                  </p>
                </article>
              );
            })}
          </div>
          {cursor ? <button type="button" onClick={() => void load(cursor)} disabled={loading || working} className="btn btn-quiet mx-auto flex">{loading ? <Spinner /> : null}{loading ? '載入中…' : '載入更多垃圾桶媒體'}</button> : null}
          {files.length ? <p className="text-center text-xs leading-5 text-surface-400">{cursor ? `已載入 ${files.length} 個媒體，較晚移入的還沒載入，請按「載入更多垃圾桶媒體」。` : `共 ${files.length} 個媒體。`}同名項目不會被覆寫；到期後無法還原。</p> : null}
        </div>
      </Dialog>
      <MediaPreviewModal zIndex={80} media={preview?.media ?? null} allFiles={orderedFiles} onClose={onClosePreview} triggerElement={preview?.trigger ?? null} instantClose={preview?.instant} />
    </>,
    document.body
  );
}
