'use client';

import type { DragEvent, ReactNode } from 'react';

import { getMediaName, isGeneratedName, isHeic } from '@/lib/media-name';
import { type CardInteractionProps, useCardInteractions } from './hooks/useCardInteractions';
import type { FilterOption } from './hooks/useMediaData';
import { makeSelectionId, SelectionId } from './hooks/useSelection';
import { CheckIcon, MoreIcon } from './icons';
import { MediaThumbnail } from './MediaThumbnail';
import { MediaFile } from './types';

// 影片排在最前面時，往後找幾格內的第一張照片來放大，順序最多只差一格。
const FEATURE_WINDOW = 4;
const FEATURE_MIN_FILES = 5;

export function MediaSection({
  allFilesCount,
  files,
  hasMore,
  onSelect,
  filter,
  compact,
  controls,
  searchQuery,
  showSearchEmpty = true,
  isAdmin,
  isSelected,
  selectionMode,
  onItemClick,
  onToggleSelect,
  onContextMenu,
  onDragStart,
  onDragEnd,
  ambientKey,
  onAmbientImage
}: CardInteractionProps & {
  allFilesCount: number;
  files: MediaFile[];
  hasMore: boolean;
  onSelect: (file: MediaFile, trigger: HTMLElement) => void;
  filter: FilterOption;
  compact: boolean;
  /** 標題列右側的篩選。資料夾裡只有照片時，篩選併入上方控制列，標題列也不必出現。 */
  controls?: ReactNode;
  searchQuery: string;
  /** 搜尋沒有任何結果時，由上層的提示說明，這裡不再重複。 */
  showSearchEmpty?: boolean;
  isSelected: (id: SelectionId) => boolean;
  onDragStart?: (file: MediaFile, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  /** 這張照片載入後交給 onAmbientImage，當作頁首光暈的顏色來源。 */
  ambientKey?: string;
  onAmbientImage?: (image: HTMLImageElement) => void;
}) {
  const interactionsFor = useCardInteractions({ isAdmin, selectionMode, onItemClick, onToggleSelect, onContextMenu });
  const query = searchQuery.trim();
  const isFiltered = Boolean(query) || filter !== 'all';

  if (!allFilesCount) return null;

  const featuredKey = !isAdmin && !isFiltered && !compact && files.length >= FEATURE_MIN_FILES
    ? files.slice(0, FEATURE_WINDOW).find((file) => file.type === 'image' && !isHeic(file.key))?.key
    : undefined;

  // 管理時要對照完整檔名；一般瀏覽只顯示自己取的名字，搜尋時則說明為什麼會出現在結果裡。
  const captionFor = (name: string) => {
    if (isAdmin) return name;
    if (!query && (compact || isGeneratedName(name))) return null;
    return name.replace(/\.[^.]+$/, '');
  };

  return (
    <section aria-labelledby="media-section-title" className="space-y-3.5">
      {controls ? (
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-t border-hairline pt-3">
          <h2 id="media-section-title" className="text-[15px] leading-6 font-medium whitespace-nowrap text-surface-100">照片與影片</h2>
          <span className="mr-auto text-[13px] leading-5 text-surface-400 tabular-nums">{files.length}</span>
          <div className="flex items-center gap-3 max-[359px]:w-full max-[359px]:justify-between">{controls}</div>
        </div>
      ) : <h2 id="media-section-title" className="sr-only">照片與影片</h2>}

      {files.length === 0 && (showSearchEmpty || !query) ? (
        <p className="py-10 text-center text-sm leading-6 text-surface-400">
          {query
            ? `沒有找到包含「${query}」的媒體，請換個關鍵字或清除搜尋。`
            : '這個分類目前沒有媒體，請切換其他類型或回到全部。'}
        </p>
      ) : null}

      <div className="photo-grid" data-compact={compact || undefined} data-selecting={selectionMode || undefined}>
        {files.map((item) => {
          const id = makeSelectionId(item.key, false);
          const name = getMediaName(item.key);
          const selected = isAdmin && isSelected(id);
          const featured = item.key === featuredKey;
          const caption = captionFor(name);
          const interactions = interactionsFor({ key: item.key, isFolder: false }, (trigger) => onSelect(item, trigger));
          return (
            <article
              key={item.key}
              className="tile"
              data-tile
              data-feature={featured || undefined}
              data-selected={selected || undefined}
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
                className="tile-open"
                data-media-key={item.key}
                title={caption ? name : undefined}
                aria-label={isAdmin && selectionMode ? `${selected ? '取消選取' : '選取'}媒體 ${name}` : `預覽媒體 ${name}`}
              >
                <div className="thumb-frame h-full w-full overflow-hidden">
                  <MediaThumbnail media={item} large={featured} onImageLoad={item.key === ambientKey ? onAmbientImage : undefined} />
                </div>
                {caption ? (
                  <span className={`tile-caption ${item.type === 'video' ? 'pr-20' : ''}`}>
                    <span className="min-w-0 truncate">{caption}</span>
                  </span>
                ) : null}
              </button>

              {isAdmin ? (
                <>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleSelect(id);
                    }}
                    onTouchStart={(event) => event.stopPropagation()}
                    className="tile-control tile-check"
                    aria-label={`${selected ? '取消選取' : '選取'} ${name}`}
                    aria-pressed={selected}
                  >
                    <CheckIcon key={String(selected)} className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onContextMenu(event, { key: item.key, isFolder: false });
                    }}
                    onTouchStart={(event) => event.stopPropagation()}
                    className="tile-control tile-more"
                    aria-label={`更多操作 ${name}`}
                  >
                    <MoreIcon />
                  </button>
                </>
              ) : null}
            </article>
          );
        })}
      </div>

      {!hasMore && files.length > 0 ? (
        <p className="pt-6 text-center text-[13px] leading-5 text-surface-400">{isFiltered ? '符合條件' : '已顯示全部'} {files.length} 個媒體</p>
      ) : null}
    </section>
  );
}
