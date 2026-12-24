'use client';

import { type DragEvent, useState } from 'react';

import { parseFolderName } from '@/lib/folder-name';
import { ArrowUpIcon, FolderIcon } from './icons';
import type { FolderItem } from './types';

/**
 * 拖曳照片時固定在頂部的放置列。相簿卡片可能在好幾個畫面之外，不必一邊拖一邊捲。
 * 只給滑鼠用；鍵盤與觸控走選取後的「移動」。
 */
export function DropStrip({ parentLabel, folders, onDrop }: {
  /** 上一層的名稱；已在根目錄時為 null。 */
  parentLabel: string | null;
  folders: FolderItem[];
  onDrop: (key: string | null) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  if (parentLabel === null && !folders.length) return null;

  const target = (id: string, key: string | null) => ({
    'data-over': over === id || undefined,
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (over !== id) setOver(id);
    },
    onDragLeave: () => setOver((current) => (current === id ? null : current)),
    onDrop: (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); onDrop(key); },
    className: 'flex h-11 max-w-44 shrink-0 items-center gap-2 rounded-lg border border-dashed border-surface-600 px-3 text-[13px] font-medium text-surface-200 transition-colors data-over:border-solid data-over:border-primary-300 data-over:bg-primary-300 data-over:text-surface-950 [&>*]:pointer-events-none'
  });

  return (
    <div aria-hidden data-drop-strip className="fixed inset-x-0 top-(--bar-height) z-[39] animate-fade-in border-b border-hairline bg-surface-900/95">
      <div className="page flex gap-2 overflow-x-auto py-2">
        {parentLabel !== null ? <div {...target('parent', null)}><ArrowUpIcon className="size-4 shrink-0" /><span className="truncate">移到「{parentLabel}」</span></div> : null}
        {folders.map((folder) => (
          <div key={folder.key} {...target(folder.key, folder.key)}><FolderIcon className="size-4 shrink-0" /><span className="truncate">{parseFolderName(folder.name).title}</span></div>
        ))}
      </div>
    </div>
  );
}
