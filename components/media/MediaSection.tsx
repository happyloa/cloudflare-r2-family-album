'use client';

import type { DragEvent } from 'react';
import { getMediaName } from '@/lib/media-name';

import { type CardInteractionProps, useCardInteractions } from './hooks/useCardInteractions';
import { makeSelectionId, SelectionId } from './hooks/useSelection';
import { MediaThumbnail } from './MediaThumbnail';
import { MediaFile } from './types';

export function MediaSection({
  allFilesCount,
  files,
  hasMore,
  onSelect,
  filterLabel,
  filter,
  searchQuery,
  showSearchEmpty = true,
  isAdmin,
  isSelected,
  selectionMode,
  onItemClick,
  onToggleSelect,
  onContextMenu,
  onDragStart,
  onDragEnd
}: CardInteractionProps & {
  allFilesCount: number;
  files: MediaFile[];
  hasMore: boolean;
  onSelect: (file: MediaFile, trigger: HTMLElement) => void;
  filterLabel: string;
  filter: 'all' | 'image' | 'video';
  searchQuery: string;
  /** 搜尋沒有任何結果時，由上層的提示說明，這裡不再重複。 */
  showSearchEmpty?: boolean;
  isSelected: (id: SelectionId) => boolean;
  onDragStart?: (file: MediaFile, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
}) {
  const interactionsFor = useCardInteractions({ isAdmin, selectionMode, onItemClick, onToggleSelect, onContextMenu });
  const isFiltered = Boolean(searchQuery.trim()) || filter !== 'all';
  const featureFirstPhoto = !isAdmin && !isFiltered && files.length >= 3 && files[0]?.type === 'image';

  if (!allFilesCount) return null;

  const formatTimestamp = (value: string) => {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      const hours = String(parsed.getHours()).padStart(2, '0');
      const minutes = String(parsed.getMinutes()).padStart(2, '0');
      return `${year}-${month}-${day} ${hours}:${minutes}`;
    }
    return value.replace('T', ' ').replace(/Z$/, '');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-medium text-surface-300">媒體檔案</h3>
          <span className="text-xs text-surface-500">
            {filterLabel}（{files.length}）
          </span>
        </div>
      </div>

      {files.length === 0 && (showSearchEmpty || !searchQuery.trim()) && (
        <div className="rounded-2xl border border-surface-700/50 bg-surface-800/50 px-4 py-3 text-sm text-surface-100">
          {searchQuery.trim()
            ? `沒有找到包含「${searchQuery.trim()}」的媒體，請換個關鍵字或清除搜尋。`
            : '這個分類目前沒有媒體，請切換其他類型或回到全部。'}
        </div>
      )}

      <div className={`album-gallery ${featureFirstPhoto ? 'album-gallery-featured' : ''}`}>
        {files.map((item) => {
          const id = makeSelectionId(item.key, false);
          const selected = isAdmin && isSelected(id);
          const interactions = interactionsFor({ key: item.key, isFolder: false }, (trigger) => onSelect(item, trigger));
          return (
            <article
              key={item.key}
              className={`group relative min-w-0 overflow-hidden rounded-lg border transition-colors ${
                selected
                  ? 'border-primary-500 ring-2 ring-primary-500/60'
                  : 'border-transparent hover:border-surface-700'
              }`}
              {...interactions.card}
              draggable={isAdmin}
              onDragStart={(event) => {
                if (!isAdmin) return;
                event.stopPropagation();
                onDragStart?.(item, event);
              }}
              onDragEnd={() => onDragEnd?.()}
            >
              <button
                type="button"
                {...interactions.button}
                className="flex h-full w-full cursor-pointer flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-300"
                aria-label={
                  isAdmin && selectionMode
                    ? `${selected ? '取消選取' : '選取'}媒體 ${getMediaName(item.key)}`
                    : `預覽媒體 ${getMediaName(item.key)}`
                }
              >
                <MediaThumbnail media={item} />
                <div className="flex shrink-0 flex-col gap-1 px-1 py-3 text-sm text-surface-100">
                  <p className="truncate text-sm font-medium text-surface-200" title={getMediaName(item.key)}>
                    {getMediaName(item.key)}
                  </p>
                  {item.lastModified ? (
                    <p className="text-xs text-surface-400">日期：{formatTimestamp(item.lastModified)}</p>
                  ) : null}
                </div>
              </button>

              {/* 選取核取方塊（管理模式，hover 或已選取時顯示） */}
              {isAdmin ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleSelect(id);
                  }}
                  onTouchStart={(event) => event.stopPropagation()}
                  className={`absolute left-3 top-3 z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 transition-all duration-150 cursor-pointer focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 ${
                    selected
                      ? 'border-primary-400 bg-primary-500 text-surface-950'
                      : `border-white/70 bg-surface-900/60 text-transparent ${selectionMode ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100'}`
                  }`}
                  aria-label={`${selected ? '取消選取' : '選取'} ${getMediaName(item.key)}`}
                  aria-pressed={selected}
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </button>
              ) : null}

              {/* 溢位選單 ⋮（管理模式） */}
              {isAdmin ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onContextMenu(event, { key: item.key, isFolder: false });
                  }}
                  onTouchStart={(event) => event.stopPropagation()}
                  className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-surface-900/70 text-surface-200 opacity-0 ring-1 ring-white/10 backdrop-blur-sm transition-all duration-150 hover:bg-surface-900 hover:text-white group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 [@media(hover:none)]:opacity-100 cursor-pointer"
                  aria-label={`更多操作 ${getMediaName(item.key)}`}
                >
                  <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                    <circle cx="12" cy="5" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="12" cy="19" r="1.6" />
                  </svg>
                </button>
              ) : null}

            </article>
          );
        })}
      </div>

      {!hasMore && files.length > 0 ? (
        <p className="py-4 text-center text-xs text-surface-400">{isFiltered ? '符合條件' : '已顯示全部'} {files.length} 個媒體</p>
      ) : null}
    </div>
  );
}
