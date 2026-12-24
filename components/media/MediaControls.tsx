'use client';

import { type ReactNode, useRef } from 'react';

import type { FilterOption, SortDir, SortKey } from './hooks/useMediaData';
import { ArrowDownIcon, CloseIcon, GridDenseIcon, GridIcon, SearchIcon } from './icons';
import { Segmented } from './Segmented';

const SORT_OPTIONS = [
  { key: 'date', label: '日期' },
  { key: 'name', label: '名稱' },
  { key: 'size', label: '大小' }
] as const;

const FILTER_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'image', label: '圖片' },
  { key: 'video', label: '影片' }
] as const;

/** 只影響照片牆的類型篩選與疏密。 */
export function MediaFilters({ filter, onFilterChange, compact, onCompactChange }: {
  filter: FilterOption;
  onFilterChange: (value: FilterOption) => void;
  compact: boolean;
  onCompactChange: (value: boolean) => void;
}) {
  return (
    <>
      <Segmented label="媒體類型" options={FILTER_OPTIONS} value={filter} onChange={onFilterChange} />
      <button
        type="button"
        className="icon-btn -mr-1"
        aria-pressed={compact}
        aria-label="小縮圖"
        title={compact ? '改用大縮圖' : '改用小縮圖'}
        onClick={() => onCompactChange(!compact)}
      >
        {compact ? <GridIcon /> : <GridDenseIcon />}
      </button>
    </>
  );
}

/** 搜尋與排序，對資料夾和媒體都有作用。 */
export function MediaControls({
  searchEnabled, searchQuery, onSearchChange, sortKey, sortDir, onSortKeyChange, onSortDirToggle, children
}: {
  searchEnabled: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  sortKey: SortKey;
  sortDir: SortDir;
  onSortKeyChange: (value: SortKey) => void;
  onSortDirToggle: () => void;
  /** 沒有子資料夾時，照片牆的篩選放在同一組控制列。 */
  children?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  if (!searchEnabled) return null;

  const clear = () => { onSearchChange(''); inputRef.current?.focus(); };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="search min-w-0 flex-[1_1_8.5rem] sm:max-w-72">
        <SearchIcon className="pointer-events-none absolute left-3 size-[1.125rem]" />
        <input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && searchQuery) { event.preventDefault(); onSearchChange(''); }
            // 結果隨打隨出，手機鍵盤的「搜尋」鍵用來收起鍵盤。
            if (event.key === 'Enter' && window.matchMedia('(pointer: coarse)').matches) event.currentTarget.blur();
          }}
          placeholder="搜尋名稱"
          aria-label="搜尋資料夾與媒體"
        />
        {searchQuery ? (
          <button type="button" onClick={clear} aria-label="清除搜尋" title="清除搜尋" className="absolute right-0 flex h-full w-10 items-center justify-center rounded-[10px] text-surface-400 transition-colors hover:text-surface-50">
            <CloseIcon className="size-4" />
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-1">
        <Segmented label="排序方式" options={SORT_OPTIONS} value={sortKey} onChange={onSortKeyChange} />
        <button
          type="button"
          onClick={onSortDirToggle}
          className="icon-btn -mr-1"
          aria-label={sortDir === 'asc' ? '改為遞減' : '改為遞增'}
          title={sortDir === 'asc' ? '目前遞增，改為遞減' : '目前遞減，改為遞增'}
        >
          <ArrowDownIcon className={`size-[1.125rem] transition-transform duration-300 ${sortDir === 'asc' ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {children ? <div className="flex w-full items-center justify-between gap-1 sm:ml-auto sm:w-auto">{children}</div> : null}
    </div>
  );
}
