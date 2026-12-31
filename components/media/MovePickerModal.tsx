'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { getDepth, getParentPath, getPathTrail } from '@/lib/path';
import { ROOT_LABEL } from './constants';
import { Dialog, DialogHeader, Spinner } from './Dialog';
import { usePresence } from './hooks/usePresence';
import { ChevronRightIcon, FolderIcon, HomeIcon } from './icons';
import { fetchListingPage, mergeItemsByKey } from './listing';
import { FolderItem, MediaTarget } from './types';

const FOLDER_PAGE_SIZE = 100;

type MovePickerModalProps = {
  open: boolean;
  items: MediaTarget[];
  startPrefix: string;
  maxDepth: number;
  onCancel: () => void;
  onConfirm: (targetPrefix: string) => void | Promise<void>;
};

/**
 * MovePickerModal: 以資料夾瀏覽方式選擇移動目的地（取代輸入路徑）
 * 單一移動與批次移動共用。會擋掉「移到自己/子資料夾」與超過層數的目的地。
 */
export function MovePickerModal({ open, items, ...props }: MovePickerModalProps) {
  // 關閉後呼叫端會清空 items，離場動畫仍顯示原本的內容。
  const { shown, closing, round } = usePresence(open ? items : null);
  // 每次開啟都重新掛載，從目前的資料夾開始瀏覽。
  return shown ? <MovePicker key={round} items={shown} closing={closing} {...props} /> : null;
}

function MovePicker({
  items,
  closing,
  startPrefix,
  maxDepth,
  onCancel,
  onConfirm
}: Omit<MovePickerModalProps, 'open'> & { closing: boolean }) {
  const [origin, setOrigin] = useState(startPrefix);
  const [browsePrefix, setBrowsePrefix] = useState(startPrefix);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  // 開著時按瀏覽器的返回會換資料夾，目的地跟著回到新的位置。
  if (!closing && origin !== startPrefix) {
    setOrigin(startPrefix);
    setBrowsePrefix(startPrefix);
    setSubmitting(false);
  }

  // 子資料夾的排序可能在照片之後，所以一路載完所有分頁，第一頁到了就先顯示。
  // 中途失敗時保留已載入的資料夾，由「再試一次」從同一個位置接續。
  const loadFolders = async (startCursor: string | null = null) => {
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    const isStale = () => requestRef.current !== controller;
    setLoadError(null);
    if (!startCursor) {
      setLoading(true);
      setFolders([]);
      setNextCursor(null);
    }

    let cursor = startCursor;
    try {
      do {
        const data = await fetchListingPage({ prefix: browsePrefix, cursor, limit: FOLDER_PAGE_SIZE, controller });
        if (isStale()) return;
        cursor = data.nextCursor ?? null;
        setFolders(current => mergeItemsByKey(current, data.folders ?? []));
        setNextCursor(cursor);
        setLoading(false);
      } while (cursor);
    } catch {
      if (!isStale()) setLoadError('無法載入目的地資料夾，請檢查連線後再試一次。');
    } finally {
      if (!isStale()) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  };

  // 換位置、關閉或卸載時，中止還沒讀完的清單。
  useEffect(() => {
    if (closing) return;
    void loadFolders();
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [browsePrefix, startPrefix, closing]);

  const trail = [{ label: ROOT_LABEL, key: '' }, ...getPathTrail(browsePrefix)];
  const sourceFolderKeys = items.filter((item) => item.isFolder).map((item) => item.key);
  const movingFolder = sourceFolderKeys.length > 0;

  const isSourceOrDescendant = (folderKey: string) =>
    sourceFolderKeys.some((src) => folderKey === src || folderKey.startsWith(`${src}/`));

  const browseDepth = getDepth(browsePrefix);
  const targetTooDeep = movingFolder ? browseDepth + 1 > maxDepth : browseDepth > maxDepth;
  const targetIsSource = isSourceOrDescendant(browsePrefix);
  const alreadyHere = items.every((item) => getParentPath(item.key) === browsePrefix);
  const confirmDisabled = submitting || loading || (Boolean(loadError) && !nextCursor) || targetTooDeep || targetIsSource || alreadyHere;
  const canEnter = (folderKey: string) => !isSourceOrDescendant(folderKey) && getDepth(folderKey) <= (movingFolder ? maxDepth - 1 : maxDepth);

  const handleConfirm = async () => {
    if (confirmDisabled) return;
    setSubmitting(true);
    try {
      await onConfirm(browsePrefix);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog closing={closing} busy={submitting} size="md" labelledBy={titleId} describedBy={descriptionId} onClose={onCancel}>
      <div className="flex flex-col gap-4">
        <DialogHeader titleId={titleId} descriptionId={descriptionId} title={`移動 ${items.length} 個項目`}>
          點選資料夾進入，再按「移動到這裡」。
        </DialogHeader>

        {/* 目的地麵包屑 */}
        <nav aria-label="目的地路徑" className="-mx-1.5 flex flex-wrap items-center text-sm">
          {trail.map((crumb, index) => {
            const isLast = index === trail.length - 1;
            return (
              <span key={crumb.key} className="flex min-w-0 items-center">
                {index > 0 ? <ChevronRightIcon className="size-3.5 shrink-0 text-surface-500" /> : null}
                <button
                  type="button"
                  onClick={() => setBrowsePrefix(crumb.key)}
                  disabled={submitting}
                  aria-current={isLast ? 'location' : undefined}
                  className={`flex min-h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 font-medium transition-colors hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-50 ${isLast ? 'text-surface-50' : 'text-surface-300'}`}
                >
                  {index === 0 ? <><HomeIcon className="size-4 shrink-0" />{crumb.label}</> : <span className="truncate">{crumb.label}</span>}
                </button>
              </span>
            );
          })}
        </nav>

        {/* 子資料夾清單 */}
        <div aria-label="可選擇的目的地資料夾" className="h-[min(18rem,40dvh)] min-h-32 shrink-0 overflow-y-auto rounded-2xl bg-surface-950/60 p-1.5">
          {loading ? (
            <div role="status" aria-live="polite" className="flex h-full items-center justify-center text-primary-300">
              <Spinner className="size-6" />
              <span className="sr-only">正在載入資料夾</span>
            </div>
          ) : loadError && !nextCursor ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
              <p role="alert" className="text-sm text-red-200">{loadError}</p>
              <button type="button" onClick={() => void loadFolders()} disabled={submitting} className="btn btn-quiet">
                再試一次
              </button>
            </div>
          ) : (
            <div key={browsePrefix} className="animate-rise-in">
              {folders.length === 0 ? (
                <p className="px-4 py-12 text-center text-sm text-surface-400">
                  {nextCursor ? '目前載入的項目裡沒有資料夾，仍在載入剩餘項目。' : '此資料夾沒有子資料夾'}
                </p>
              ) : (
                folders.map((folder) => {
                  const enterable = canEnter(folder.key);
                  const isSource = isSourceOrDescendant(folder.key);
                  return (
                    <button
                      key={folder.key}
                      type="button"
                      disabled={submitting || !enterable}
                      onClick={() => setBrowsePrefix(folder.key)}
                      aria-label={`${folder.name || '未命名'}${isSource ? '，來源資料夾，無法選擇' : !enterable ? '，已達最大層數' : '，進入資料夾'}`}
                      className="group flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-surface-100 transition-colors hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
                    >
                      <FolderIcon className="size-5 shrink-0 text-surface-400" />
                      <span className="min-w-0 flex-1 truncate">{folder.name || '未命名'}</span>
                      {isSource ? (
                        <span className="text-xs text-surface-400">來源</span>
                      ) : !enterable ? (
                        <span className="text-xs text-surface-400">已達層數</span>
                      ) : (
                        <ChevronRightIcon className="size-4 text-surface-500 transition-transform group-hover:translate-x-0.5" />
                      )}
                    </button>
                  );
                })
              )}
              {/* 清單會自己載到最後一頁，所以還有下一頁又沒有錯誤時，就是正在載入。 */}
              {nextCursor ? (
                <div className="p-1.5">
                  {loadError ? <p role="alert" className="pb-2 text-sm text-red-200">{loadError}</p> : null}
                  <button
                    type="button"
                    onClick={() => void loadFolders(nextCursor)}
                    disabled={!loadError || submitting}
                    className="btn btn-quiet w-full"
                  >
                    {loadError ? '再試一次' : <><Spinner />載入中…</>}
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="space-y-1 text-sm">
          <p className="break-all text-surface-400">
            目的地：<span className="font-medium text-surface-100">{browsePrefix || ROOT_LABEL}</span>
          </p>
          {alreadyHere ? <p className="text-surface-300">項目已經在這個資料夾，請選其他位置。</p> : null}
          {targetTooDeep ? <p className="text-red-300">移動後會超過 {maxDepth} 層</p> : null}
          {targetIsSource ? <p className="text-red-300">不能移動到自己或其子資料夾</p> : null}
        </div>

        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={submitting} className="btn btn-quiet">取消</button>
          <button type="button" onClick={handleConfirm} disabled={confirmDisabled} className="btn btn-primary">
            {submitting ? <Spinner /> : null}移動到這裡
          </button>
        </div>
      </div>
    </Dialog>
  );
}
