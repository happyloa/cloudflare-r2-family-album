'use client';

import { type CSSProperties, type DragEvent, useEffect, useMemo, useRef, useState } from 'react';

import { formatFolderDate, parseFolderName } from '@/lib/folder-name';
import { type FolderCover, loadFolderCover, onFolderCoverForgotten } from './folderCovers';
import { type CardInteractionProps, useCardInteractions } from './hooks/useCardInteractions';
import { makeSelectionId, SelectionId } from './hooks/useSelection';
import { CheckIcon, ChevronDownIcon, FilmIcon, MoreIcon } from './icons';
import { FolderItem } from './types';

// 記住各年份分組的收合狀態（跨重新整理/導覽）
const GROUP_STORAGE_KEY = 'familyAlbum.folderGroups.collapsed';
const UNDATED = '其他';
// 對應 globals.css 裡 .album-grid 在各寬度的欄數。
const COLUMN_STEPS = [2, 3, 4, 6];

/**
 * 依名稱開頭的 4 位數年份分組（無年份者歸「其他」，一律放最後），預設年份新到舊。
 * 範圍選取也用這個順序，才會和畫面一致。
 */
export function groupFoldersByYear(folders: FolderItem[], oldestFirst = false) {
  const groups = new Map<string, FolderItem[]>();
  for (const folder of folders) {
    const year = /^\d{4}/.exec(folder.name)?.[0] ?? UNDATED;
    groups.set(year, [...(groups.get(year) ?? []), folder]);
  }
  return [...groups].sort(([a], [b]) => {
    if (a === UNDATED) return 1;
    if (b === UNDATED) return -1;
    return oldestFirst ? a.localeCompare(b) : b.localeCompare(a);
  });
}

function firstGrapheme(text: string) {
  if (typeof Intl.Segmenter !== 'function') return [...text][0] ?? '';
  return new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' }).segment(text)[Symbol.iterator]().next().value?.segment ?? '';
}

/** 接近畫面時才讀封面；沒有照片可用時，顯示名稱的第一個字。 */
function AlbumCover({ prefix, title }: { prefix: string; title: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [revision, setRevision] = useState(0);
  const [cover, setCover] = useState<FolderCover | null>(null);
  const [broken, setBroken] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: '400px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => onFolderCoverForgotten((forgotten) => { if (forgotten === prefix) setRevision((value) => value + 1); }), [prefix]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    loadFolderCover(prefix).then((next) => {
      if (cancelled) return;
      setCover(next);
      setBroken(0);
    }, () => { /* 封面只是裝飾，讀不到就維持文字版。 */ });
    return () => { cancelled = true; };
  }, [near, prefix, revision]);

  const source = cover?.images[broken];
  return (
    <span ref={ref} className="album-cover" aria-hidden>
      <span className="album-initial">{cover && !cover.images.length && cover.hasVideo ? <FilmIcon className="size-12" /> : firstGrapheme(title)}</span>
      {source ? (
        <img
          key={source}
          src={source}
          alt=""
          draggable={false}
          decoding="async"
          className="relative"
          data-loaded={loaded ? '' : undefined}
          onLoad={() => setLoaded(true)}
          onError={() => { setLoaded(false); setBroken((index) => index + 1); }}
        />
      ) : null}
    </span>
  );
}

export function FolderGrid({
  folders,
  isAdmin,
  onEnter,
  isRootLevel = true,
  searching = false,
  oldestFirst = false,
  isDragging,
  onDropItem,
  onItemDragStart,
  onItemDragEnd,
  isSelected,
  selectionMode,
  onItemClick,
  onToggleSelect,
  onContextMenu
}: CardInteractionProps & {
  folders: FolderItem[];
  onEnter: (key: string) => void;
  isRootLevel?: boolean;
  searching?: boolean;
  oldestFirst?: boolean;
  isDragging?: boolean;
  onDropItem?: (folderKey: string) => void;
  onItemDragStart?: (folderKey: string, event: DragEvent<HTMLElement>) => void;
  onItemDragEnd?: () => void;
  isSelected: (id: SelectionId) => boolean;
}) {
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return JSON.parse(window.localStorage.getItem(GROUP_STORAGE_KEY) ?? '{}') ?? {};
    } catch {
      return {};
    }
  });
  const interactionsFor = useCardInteractions({ isAdmin, selectionMode, onItemClick, onToggleSelect, onContextMenu });

  // 收合狀態變動時寫回 localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(GROUP_STORAGE_KEY, JSON.stringify(collapsedGroups));
    } catch {
      /* 忽略（無痕模式等情況） */
    }
  }, [collapsedGroups]);

  const folderGroups = useMemo(() => groupFoldersByYear(folders, oldestFirst), [folders, oldestFirst]);

  if (!folders.length) return null;

  // 搜尋時顯示所有符合的群組，不更動原本的收合偏好。
  const isGroupExpanded = (year: string) => searching || !collapsedGroups[year];
  const allExpanded = folderGroups.every(([year]) => isGroupExpanded(year));
  const toggleAll = () => setCollapsedGroups(Object.fromEntries(folderGroups.map(([year]) => [year, allExpanded])));

  const renderCard = (folder: FolderItem) => {
    const id = makeSelectionId(folder.key, true);
    const name = folder.name || '未命名';
    const { title, date } = parseFolderName(name);
    const selected = isAdmin && isSelected(id);
    const interactions = interactionsFor({ key: folder.key, isFolder: true }, () => onEnter(folder.key));

    return (
      <article
        key={folder.key}
        className="album-card"
        data-selected={selected || undefined}
        data-drop={dropTarget === folder.key || undefined}
        draggable={isAdmin}
        {...interactions.card}
        onDragStart={(event) => {
          if (!isAdmin) return;
          event.stopPropagation();
          onItemDragStart?.(folder.key, event);
        }}
        onDragEnd={() => onItemDragEnd?.()}
        onDragOver={(event) => {
          if (!isDragging) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (dropTarget !== folder.key) setDropTarget(folder.key);
        }}
        onDragLeave={(event) => {
          if (dropTarget === folder.key && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
        }}
        onDrop={(event) => {
          if (!isDragging) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTarget(null);
          onDropItem?.(folder.key);
        }}
      >
        <button
          type="button"
          {...interactions.button}
          className="album-open"
          aria-label={
            isDragging
              ? `將項目移動到 ${name} 資料夾`
              : isAdmin && selectionMode
                ? `${selected ? '取消選取' : '選取'}資料夾 ${name}`
                : `開啟資料夾 ${name}`
          }
        >
          <span className="album-stack block">
            <span className="album-sheet album-sheet-2" aria-hidden />
            <span className="album-sheet album-sheet-1" aria-hidden />
            <AlbumCover prefix={folder.key} title={title} />
          </span>
          <span className="mt-3 block">
            <span className="line-clamp-2 text-[15px] leading-[1.375rem] font-medium break-words text-surface-100">{title}</span>
            {date ? <span className="mt-0.5 block text-[13px] leading-5 text-surface-400 tabular-nums">{formatFolderDate(date, { year: !isRootLevel })}</span> : null}
          </span>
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
              className="tile-control tile-check mt-2.5"
              aria-label={`${selected ? '取消選取' : '選取'} ${name}`}
              aria-pressed={selected}
            >
              <CheckIcon key={String(selected)} className="size-4" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onContextMenu(event, { key: folder.key, isFolder: true });
              }}
              onTouchStart={(event) => event.stopPropagation()}
              className="tile-control tile-more mt-2.5"
              aria-label={`更多操作 ${name}`}
            >
              <MoreIcon />
            </button>
          </>
        ) : null}
      </article>
    );
  };

  return (
    <section aria-labelledby="folder-section-title" data-selecting={selectionMode || undefined}>
      <h2 id="folder-section-title" className="sr-only">相簿</h2>
      <div className="album-grid">
        {!isRootLevel ? folders.map(renderCard) : folderGroups.map(([year, groupFolders], index) => {
          const expanded = isGroupExpanded(year);
          // 欄數不足一列的年份只佔自己需要的寬度，幾個小年份可以並排，不留一大塊空白。
          const spans = Object.fromEntries(COLUMN_STEPS.map((columns) => [
            `--span-${columns}`,
            index === 0 && folderGroups.length > 1 ? Math.max(Math.min(groupFolders.length, columns), Math.min(2, columns)) : Math.min(Math.max(groupFolders.length, 1), columns)
          ]));
          return (
            <div key={year} className="album-group" style={spans as CSSProperties}>
              <header className="flex flex-wrap items-baseline gap-x-4 border-t border-hairline pt-3">
                <h3 className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setCollapsedGroups((previous) => ({ ...previous, [year]: expanded }))}
                    aria-expanded={expanded}
                    disabled={searching}
                    className="group flex min-h-11 items-baseline gap-2.5 rounded-md text-left"
                  >
                    <span className={year === UNDATED ? 'text-xl leading-10 font-medium text-surface-100' : 'text-[1.75rem] leading-10 font-light text-surface-50 tabular-nums sm:text-[2rem]'}>
                      {year === UNDATED ? '其他相簿' : year}
                    </span>{' '}
                    <span className="text-[13px] whitespace-nowrap text-surface-400 tabular-nums">{groupFolders.length} 本</span>
                    {searching ? null : <ChevronDownIcon className={`size-4 self-center text-surface-500 transition-transform duration-300 group-hover:text-surface-200 ${expanded ? '' : '-rotate-90'}`} />}
                  </button>
                </h3>
                {index === 0 && folderGroups.length > 1 && !searching ? (
                  <button type="button" onClick={toggleAll} className="link-btn ml-auto min-h-11 text-[13px] whitespace-nowrap">
                    {allExpanded ? '全部收合' : '全部展開'}
                  </button>
                ) : null}
              </header>
              {expanded ? groupFolders.map(renderCard) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
