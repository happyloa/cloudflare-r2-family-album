'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { BUCKET_LIMIT_BYTES } from '@/lib/constants';
import { useFocusTrap } from './hooks/useFocusTrap';
import { usePresence } from './hooks/usePresence';
import { CloseIcon, FolderPlusIcon, LogoutIcon, MoveIcon, PencilIcon, PlusIcon, TrashIcon, UploadIcon } from './icons';

function formatBytes(bytes: number) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  // base-1000 以貼近多數雲端服務的顯示方式
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  return `${(bytes / 1000 ** index).toFixed(index >= 2 ? 1 : 0)} ${units[index]}`;
}

type Usage = { usageBytes: number | null; loading: boolean; error: string };

function UsageMeter({ usageBytes, loading, error }: Usage) {
  const failed = usageBytes === null && Boolean(error);
  const over = usageBytes !== null && usageBytes > BUCKET_LIMIT_BYTES;
  const percent = Math.min(((usageBytes ?? 0) / BUCKET_LIMIT_BYTES) * 100, 100);
  const label = usageBytes !== null ? `${formatBytes(usageBytes)} / 10 GB` : failed ? '讀取失敗' : loading ? '讀取中…' : '—';
  return (
    <div className="mt-1.5 border-t border-hairline px-3 pt-2.5 pb-1.5" title={error || undefined}>
      <div className="flex items-center justify-between gap-3 text-xs leading-5 tabular-nums">
        <span className="text-surface-400">容量</span>
        <span className={over || failed ? 'text-[#f1a7a2]' : 'text-surface-200'}>{label}</span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full transition-[width] duration-500 ${over ? 'bg-[#e08a84]' : 'bg-primary-300'}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/**
 * AdminDock: 管理模式的動作都在畫面底部，手機拇指按得到。
 * 平常是新增、垃圾桶與退出；選取項目後換成批次操作。
 */
export function AdminDock({
  selectedCount, canSelectAll, usage, uploading, canCreateFolder,
  onPickUpload, onCreateFolder, onOpenTrash, onExitAdmin,
  onSelectAll, onClearSelection, onMoveSelected, onRenameSelected, onDeleteSelected
}: {
  selectedCount: number;
  canSelectAll: boolean;
  usage: Usage;
  uploading: boolean;
  canCreateFolder: boolean;
  onPickUpload: () => void;
  onCreateFolder: () => void;
  onOpenTrash: () => void;
  onExitAdmin: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onMoveSelected: () => void;
  onRenameSelected: () => void;
  onDeleteSelected: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { shown: menuShown, closing: menuClosing } = usePresence(menuOpen || null, 130);
  const menuRef = useFocusTrap<HTMLDivElement>(menuOpen, { onEscape: () => setMenuOpen(false) });
  const addRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const selecting = selectedCount > 0;

  // 點選單外面就關閉；選單開著時不蓋一層透明遮罩，外面的按鈕一次就按得到。
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // 「新增」自己會切換開關，不能先在這裡關掉。
      if (!menuRef.current?.contains(target) && !addRef.current?.contains(target)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [menuOpen, menuRef]);

  // 登入後管理入口消失，選取結束後批次按鈕也會消失；焦點沒有著落時交給「新增」。
  useEffect(() => {
    if (selecting) { setMenuOpen(false); return; }
    const timer = window.setTimeout(() => {
      if (document.activeElement === document.body) addRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selecting]);

  const choose = (action: () => void) => () => { setMenuOpen(false); action(); };

  return (
    <div className="dock-area">
      <div className="dock">
        {selecting ? (
          <div key="selection" className="dock-face" role="toolbar" aria-label="已選取項目的操作">
            <button type="button" className="icon-btn" onClick={onClearSelection} aria-label="清除選取" title="清除選取"><CloseIcon /></button>
            <span aria-live="polite" className="px-1 text-sm font-medium whitespace-nowrap text-surface-50 tabular-nums"><span className="max-sm:sr-only">已選取 </span>{selectedCount} 項</span>
            <span className="mx-1 hidden h-5 w-px bg-hairline sm:block" aria-hidden />
            <button type="button" className="dock-btn px-2.5! sm:px-3!" onClick={onSelectAll} disabled={!canSelectAll} hidden={!canSelectAll}>全選</button>
            <button type="button" className="dock-btn max-sm:hidden!" onClick={onRenameSelected} hidden={selectedCount !== 1}><PencilIcon className="size-[1.125rem]" />改名</button>
            <button type="button" className="dock-btn px-2.5! sm:px-3!" onClick={onMoveSelected}><MoveIcon className="size-[1.125rem]" />移動</button>
            <button type="button" className="dock-btn px-2.5! sm:px-3!" data-tone="danger" onClick={onDeleteSelected}><TrashIcon className="size-[1.125rem]" />刪除</button>
          </div>
        ) : (
          <div key="idle" className="dock-face">
            <button ref={addRef} type="button" className="dock-btn" data-tone="primary" onClick={() => setMenuOpen((open) => !open)} aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}>
              <PlusIcon className={`size-[1.125rem] transition-transform duration-300 ${menuOpen ? 'rotate-45' : ''}`} strokeWidth={2} />新增
            </button>
            <button type="button" className="dock-btn" onClick={onOpenTrash} aria-label="開啟垃圾桶"><TrashIcon className="size-[1.125rem]" />垃圾桶</button>
            <button type="button" className="dock-btn" onClick={onExitAdmin}><LogoutIcon className="size-[1.125rem]" />退出管理</button>
          </div>
        )}

        {menuShown ? (
          <div
            ref={menuRef}
            id={menuId}
            role={menuClosing ? undefined : 'menu'}
            aria-label="選擇要加入的內容"
            className="menu absolute bottom-full left-0 mb-2.5 w-60"
            style={{ transformOrigin: '2.5rem 100%' }}
            data-closing={menuClosing || undefined}
            inert={menuClosing}
          >
            <button type="button" role="menuitem" className="menu-item" disabled={uploading} onClick={choose(onPickUpload)}><UploadIcon />上傳檔案</button>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={!canCreateFolder}
              title={canCreateFolder ? undefined : '已達兩層，請回上一層建立資料夾。'}
              onClick={choose(onCreateFolder)}
            >
              <FolderPlusIcon />{canCreateFolder ? '建立資料夾' : '已達資料夾層數上限'}
            </button>
            <UsageMeter {...usage} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
