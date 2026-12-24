import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { parseFolderName } from '@/lib/folder-name';
import { getMediaName } from '@/lib/media-name';
import { sanitizePath } from '@/lib/path';
import { fetchListingPage, ListingHttpError } from '../listing';
import { PREVIEW_ENTRY_KEY } from './useMediaPreview';
import { FolderItem, MediaFile, MediaTarget, MessageTone } from '../types';

export type FilterOption = 'all' | 'image' | 'video';
export type SortKey = 'name' | 'date' | 'size';
export type SortDir = 'asc' | 'desc';

// API 允許的上限。R2 只能依 key 由舊到新列出，必須載完整個資料夾才能正確地由新到舊排序，
// 也才看得到排在照片後面的子資料夾。縮圖本來就是捲到附近才下載。
const PAGE_SIZE = 200;
// 排序時每次比較都呼叫 localeCompare(…, 'zh-Hant', …) 會重建 Collator，共用一個就好。
const nameCollator = new Intl.Collator('zh-Hant', { numeric: true });

function mergeItemsByKey<T extends { key: string }>(current: T[], incoming: T[]) {
  const seen = new Set(current.map((item) => item.key));
  const merged = [...current];

  for (const item of incoming) {
    if (!seen.has(item.key)) {
      seen.add(item.key);
      merged.push(item);
    }
  }

  return merged;
}

function prependOrReplaceItems<T extends { key: string }>(current: T[], incoming: T[]) {
  if (incoming.length === 0) return current;
  const incomingKeys = new Set(incoming.map((item) => item.key));
  return [...incoming, ...current.filter((item) => !incomingKeys.has(item.key))];
}

function describeListingError(error: unknown) {
  if (error instanceof ListingHttpError) {
    return error.status === 429 ? '請稍後再試，系統暫時忙碌。' : '無法載入媒體，請稍後再試。';
  }
  if (error instanceof DOMException && error.name === 'AbortError') return '載入逾時，請再次嘗試或檢查網路。';
  return '載入媒體時發生錯誤，請稍後再試。';
}

function getFolderFromUrl() {
  if (typeof window === 'undefined') return '';
  return new URL(window.location.href).searchParams.get('folder') ?? '';
}

function syncFolderInUrl(prefix: string) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (prefix) url.searchParams.set('folder', prefix); else url.searchParams.delete('folder');
  // 沿用框架寫在 state 裡的資料，但資料夾的紀錄不能帶著預覽的標記。
  const state = { ...window.history.state, [PREVIEW_ENTRY_KEY]: false };
  window.history.pushState(state, '', `${url.pathname}${url.search}${url.hash}`);
}

const RELOAD_SCROLL_KEY = 'familyAlbum.reloadScroll';

/** 重新整理前的捲動位置；不是重新整理、換了資料夾或瀏覽器不給存時回傳 null。 */
function readReloadScroll(prefix: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(RELOAD_SCROLL_KEY) ?? 'null') as { prefix?: unknown; y?: unknown } | null;
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return entry?.type === 'reload' && saved?.prefix === prefix && typeof saved.y === 'number' ? saved.y : null;
  } catch {
    return null;
  }
}

function saveReloadScroll(prefix: string) {
  try {
    sessionStorage.setItem(RELOAD_SCROLL_KEY, JSON.stringify({ prefix, y: window.scrollY }));
  } catch { /* 不能存就維持瀏覽器自己的還原。 */ }
}

type CachedListing = { files: MediaFile[]; folders: FolderItem[] };
type FolderView = { scrollY: number; searchQuery: string; filter: FilterOption };

/** 依日期排序時，名稱寫了日期的資料夾照日期排，其餘依名稱接在後面；依大小排序對資料夾沒有意義，一律依名稱。 */
export function sortFolders(folders: FolderItem[], sortKey: SortKey, sortDir: SortDir) {
  const direction = sortDir === 'asc' ? 1 : -1;
  const byName = (a: FolderItem, b: FolderItem) => nameCollator.compare(a.name || '', b.name || '');
  if (sortKey !== 'date') return [...folders].sort((a, b) => byName(a, b) * (sortKey === 'name' ? direction : 1));

  const dates = new Map(folders.map((folder) => [folder.key, parseFolderName(folder.name || '').date]));
  return [...folders].sort((a, b) => {
    const [dateA, dateB] = [dates.get(a.key), dates.get(b.key)];
    if (dateA && dateB) return dateA === dateB ? byName(a, b) : (dateA < dateB ? -1 : 1) * direction;
    if (dateA || dateB) return dateA ? -1 : 1;
    return byName(a, b);
  });
}

type UseMediaDataProps = {
  pushMessage: (text: string, tone: MessageTone) => void;
  initialPrefix?: string;
};

/**
 * useMediaData Hook: 媒體資料管理
 * 包含：API 資料載入、過濾、搜尋、排序、分頁載入，以及樂觀更新用的本地 mutators。
 */
export function useMediaData({ pushMessage, initialPrefix = '' }: UseMediaDataProps) {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPrefix, setCurrentPrefixState] = useState(() => sanitizePath(initialPrefix));
  // 讀 ref 而非閉包裡的 currentPrefix，讓這個函式維持穩定的參照（不需要隨 currentPrefix
  // 變動而重建）。loadMedia 內部呼叫的正是這個穩定版本，才不會因為自己的 useCallback
  // 依賴只有 [pushMessage] 而永遠鎖死在掛載當下的舊 currentPrefix，導致每次背景對帳
  // 都誤判「prefix 有變」而重複 push 瀏覽器歷史紀錄。
  const setCurrentPrefix = useCallback((prefix: string) => {
    const safePrefix = sanitizePath(prefix);
    const previousPrefix = currentPrefixRef.current;
    if (safePrefix === previousPrefix) return;
    rememberView(previousPrefix);
    // 回到上層時接續原本的搜尋與位置；進入資料夾則從頭開始。
    const isParent = safePrefix === '' || previousPrefix.startsWith(`${safePrefix}/`);
    returningRef.current = isParent;
    pendingScrollRef.current = isParent ? viewsRef.current.get(safePrefix)?.scrollY ?? null : null;
    currentPrefixRef.current = safePrefix;
    syncFolderInUrl(safePrefix);
    // pushState 不會重設捲動位置；要在它之後捲動，返回時才會回到上一個資料夾原本的位置。
    window.scrollTo(0, 0);
    setCurrentPrefixState(safePrefix);
  }, []);
  const [filter, setFilter] = useState<FilterOption>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  // 隨時反映最新的 currentPrefix，供非同步的 loadMedia 判斷回應是否已經過期
  // （例如改名/移動/刪除後排程的背景對帳，若使用者在等待期間切換了資料夾，就不該套用）。
  const currentPrefixRef = useRef(currentPrefix);
  currentPrefixRef.current = currentPrefix;
  const loadedPrefixRef = useRef<string | null>(null);
  // 看過的完整清單，返回時立即顯示並在背景對帳，不必再看一次骨架，捲動位置也才接得回去。
  const listingsRef = useRef(new Map<string, CachedListing>());
  const viewsRef = useRef(new Map<string, FolderView>());
  const returningRef = useRef(false);
  const viewStateRef = useRef({ searchQuery, filter });
  viewStateRef.current = { searchQuery, filter };
  const pendingScrollRef = useRef<number | null>(null);
  // 清單還沒讀完就離開時，畫面還沒捲回去，要記的是原本要回去的位置。
  const rememberView = (prefix: string) => viewsRef.current.set(prefix, { scrollY: pendingScrollRef.current ?? window.scrollY, ...viewStateRef.current });
  const nextCursorRef = useRef<string | null>(null);
  const requestSequenceRef = useRef(0);
  const requestControllerRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const loadingMoreRef = useRef(false);

  // 載入整個資料夾的清單。silent=true 時不顯示骨架，用於樂觀更新後的背景對帳。
  // 中途失敗時，一般載入保留已讀到的分頁，由「載入更多」接續；背景對帳則維持原畫面。
  const loadMedia = useCallback(
    async (prefix = currentPrefixRef.current, options: { silent?: boolean } = {}) => {
      // A delayed silent reconcile for a folder that is no longer open must not
      // abort the active request for the newly selected folder.
      if (options.silent && prefix !== currentPrefixRef.current) return;

      const isNavigation = !options.silent && prefix !== loadedPrefixRef.current;
      const remembered = isNavigation ? listingsRef.current.get(prefix) : undefined;
      const inBackground = options.silent || remembered !== undefined;
      const requestSequence = requestSequenceRef.current + 1;
      requestSequenceRef.current = requestSequence;
      requestControllerRef.current?.abort();
      loadingMoreRef.current = false;
      loadedPrefixRef.current = prefix;
      setLoadingMore(false);
      loadingRef.current = true;
      if (!options.silent) {
        setLoadError(null);
        if (isNavigation) {
          // Do not show a previous folder's items under a new breadcrumb.
          nextCursorRef.current = null;
          setNextCursor(null);
          setFiles(remembered?.files ?? []);
          setFolders(remembered?.folders ?? []);
          const view = returningRef.current ? viewsRef.current.get(prefix) : undefined;
          setSearchQuery(view?.searchQuery ?? '');
          setFilter(view?.filter ?? 'all');
        }
        setLoading(!remembered);
      }

      const controller = new AbortController();
      requestControllerRef.current = controller;
      const isStale = () => requestSequence !== requestSequenceRef.current || prefix !== currentPrefixRef.current;

      let mergedFiles: MediaFile[] = [];
      let mergedFolders: FolderItem[] = [];
      let resolvedPrefix: string | null = null;
      let cursor: string | null = null;
      let failure: unknown = null;

      try {
        do {
          const data = await fetchListingPage({ prefix, cursor, limit: PAGE_SIZE, controller });
          // 使用者可能已經切換到別的資料夾，過期的回應（尤其是背景對帳）不套用，
          // 避免畫面被拉回已經離開的舊資料夾。
          if (isStale()) return;
          resolvedPrefix = data.prefix;
          mergedFiles = mergeItemsByKey(mergedFiles, data.files);
          mergedFolders = mergeItemsByKey(mergedFolders, data.folders);
          cursor = data.nextCursor ?? null;
        } while (cursor);
      } catch (error) {
        failure = error;
      } finally {
        // The prefix can change before its replacement request starts. The
        // latest request still owns the loading flag and must release it.
        if (requestSequence === requestSequenceRef.current) {
          requestControllerRef.current = null;
          loadingRef.current = false;
          setLoading(false);
        }
      }
      if (isStale()) return;

      if (failure && inBackground) {
        // 背景對帳失敗不蓋掉畫面，但留下紀錄方便日後排查「畫面跟 R2 對不上」的回報。
        console.warn(`[useMediaData] silent reconcile failed for prefix "${prefix}"`, failure);
        if (failure instanceof ListingHttpError) pushMessage(describeListingError(failure), 'error');
        return;
      }
      if (failure) {
        pushMessage(describeListingError(failure), 'error');
        if (resolvedPrefix === null) {
          setLoadError('無法載入這個資料夾，請檢查連線後再試一次。');
          return;
        }
      }

      setFiles(mergedFiles);
      setFolders(mergedFolders);
      setLoadError(null);
      if (failure) listingsRef.current.delete(prefix);
      else listingsRef.current.set(resolvedPrefix ?? prefix, { files: mergedFiles, folders: mergedFolders });
      nextCursorRef.current = cursor;
      setNextCursor(cursor);
      if (resolvedPrefix !== null) {
        loadedPrefixRef.current = resolvedPrefix;
        setCurrentPrefix(resolvedPrefix);
      }
    },
    [pushMessage]
  );

  // A prefix change always restarts from the first server page.
  useEffect(() => {
    const handlePopState = () => {
      const prefix = sanitizePath(getFolderFromUrl());
      // 開關預覽也會觸發 popstate，但沒有換資料夾。
      if (prefix === currentPrefixRef.current) return;
      rememberView(currentPrefixRef.current);
      returningRef.current = true;
      // 清單還記著就由瀏覽器還原捲動；要重讀時頁面還不夠高，等清單畫好再自己捲。
      pendingScrollRef.current = listingsRef.current.has(prefix) ? null : viewsRef.current.get(prefix)?.scrollY ?? null;
      currentPrefixRef.current = prefix;
      setCurrentPrefixState(prefix);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  // 瀏覽器在骨架還在時就還原捲動，長的相簿會停在半路，所以自己記下位置，清單畫好再捲回去。
  useEffect(() => {
    pendingScrollRef.current = readReloadScroll(currentPrefixRef.current);
    const save = () => saveReloadScroll(currentPrefixRef.current);
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, []);
  useEffect(() => {
    void loadMedia(currentPrefix);
  }, [currentPrefix, loadMedia]);

  // 清單畫好、頁面有足夠高度後才捲回原位。
  useLayoutEffect(() => {
    if (pendingScrollRef.current === null || loadedPrefixRef.current !== currentPrefix || loading || loadError) return;
    window.scrollTo(0, pendingScrollRef.current);
    pendingScrollRef.current = null;
  }, [files, folders, currentPrefix, loading, loadError]);

  /** 內容有增減時丟掉記住的清單，下次進入會重新讀取；搜尋、篩選與位置不受影響。 */
  const forgetListings = useCallback(() => listingsRef.current.clear(), []);

  useEffect(() => {
    return () => {
      requestSequenceRef.current += 1;
      requestControllerRef.current?.abort();
      requestControllerRef.current = null;
    };
  }, []);

  // ── 樂觀更新用的本地 mutators ──
  // 從目前清單移除指定項目（移動/刪除後立即反映，再背景對帳）
  const removeLocalItems = useCallback((items: MediaTarget[]) => {
    const fileKeys = new Set(items.filter((i) => !i.isFolder).map((i) => i.key));
    const folderKeys = new Set(items.filter((i) => i.isFolder).map((i) => i.key));
    if (fileKeys.size) setFiles((prev) => prev.filter((f) => !fileKeys.has(f.key)));
    if (folderKeys.size) setFolders((prev) => prev.filter((f) => !folderKeys.has(f.key)));
  }, []);

  const upsertLocalItems = useCallback(
    ({
      files: incomingFiles = [],
      folders: incomingFolders = [],
      prefix
    }: {
      files?: MediaFile[];
      folders?: FolderItem[];
      /** Ignore an async mutation response if the user has since navigated elsewhere. */
      prefix?: string;
    }) => {
      if (prefix !== undefined && sanitizePath(prefix) !== currentPrefixRef.current) return;
      if (incomingFiles.length) {
        setFiles((current) => prependOrReplaceItems(current, incomingFiles));
      }
      if (incomingFolders.length) {
        setFolders((current) => prependOrReplaceItems(current, incomingFolders));
      }
    },
    []
  );

  const filterVisible = files.length > 0 || nextCursor !== null;
  const searchEnabled = files.length > 0 || folders.length > 0 || nextCursor !== null;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  // 還沒讀到清單時也是空的，這時不能把返回時接續的搜尋與篩選清掉。
  const settled = !loading && !loadError;

  // 若目前過濾選項隱藏，自動重設為 "all"
  useEffect(() => {
    if (settled && !filterVisible && filter !== 'all') {
      setFilter('all');
    }
  }, [settled, filterVisible, filter]);

  // 若搜尋功能停用，清空搜尋字串
  useEffect(() => {
    if (settled && !searchEnabled && searchQuery) {
      setSearchQuery('');
    }
  }, [settled, searchEnabled, searchQuery]);

  const fileName = (file: MediaFile) => getMediaName(file.key);

  // 計算過濾與搜尋後的檔案列表
  const filteredFiles = useMemo(() => {
    const byType = filterVisible && filter !== 'all' ? files.filter((file) => file.type === filter) : files;
    if (!searchEnabled || !normalizedQuery) return byType;
    return byType.filter((file) => fileName(file).toLowerCase().includes(normalizedQuery));
  }, [files, filter, filterVisible, searchEnabled, normalizedQuery]);

  // 套用排序
  const sortedFiles = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const sorted = [...filteredFiles].sort((a, b) => {
      if (sortKey === 'size') {
        return ((a.size ?? 0) - (b.size ?? 0)) * dir;
      }
      if (sortKey === 'date') {
        const ta = a.lastModified ? Date.parse(a.lastModified) : 0;
        const tb = b.lastModified ? Date.parse(b.lastModified) : 0;
        return (ta - tb) * dir;
      }
      return nameCollator.compare(fileName(a), fileName(b)) * dir;
    });
    return sorted;
  }, [filteredFiles, sortKey, sortDir]);

  const sortedFolders = useMemo(() => sortFolders(folders, sortKey, sortDir), [folders, sortKey, sortDir]);

  const filteredFolders = useMemo(() => {
    if (!normalizedQuery) return sortedFolders;
    return sortedFolders.filter((folder) => (folder.name || '').toLowerCase().includes(normalizedQuery));
  }, [sortedFolders, normalizedQuery]);

  // 只有載入中途失敗時才會有剩下的分頁；接續時一路讀到最後，再次失敗就停在該頁等使用者重試。
  const hasMore = nextCursor !== null;
  const loadMore = useCallback(async () => {
    let cursor = nextCursorRef.current;
    const prefix = loadedPrefixRef.current;

    if (
      cursor === null ||
      prefix === null ||
      prefix !== currentPrefixRef.current ||
      loadingRef.current ||
      loadingMoreRef.current
    ) {
      return;
    }

    const requestSequence = requestSequenceRef.current + 1;
    requestSequenceRef.current = requestSequence;
    const controller = new AbortController();
    requestControllerRef.current = controller;
    const isStale = () => requestSequence !== requestSequenceRef.current || prefix !== currentPrefixRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      do {
        const data = await fetchListingPage({ prefix, cursor, limit: PAGE_SIZE, controller });
        if (isStale()) return;
        setFiles((current) => mergeItemsByKey(current, data.files));
        setFolders((current) => mergeItemsByKey(current, data.folders));
        cursor = data.nextCursor ?? null;
        nextCursorRef.current = cursor;
        setNextCursor(cursor);
      } while (cursor);
    } catch (error) {
      if (isStale()) return;
      pushMessage(describeListingError(error), 'error');
    } finally {
      if (!isStale()) {
        requestControllerRef.current = null;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [pushMessage]);

  return {
    files,
    folders: sortedFolders,
    filteredFolders,
    loading,
    loadError,
    loadingMore,
    currentPrefix,
    setCurrentPrefix,
    loadMedia,
    forgetListings,
    removeLocalItems,
    upsertLocalItems,
    filter,
    setFilter,
    searchQuery,
    setSearchQuery,
    sortKey,
    setSortKey,
    sortDir,
    setSortDir,
    hasMore,
    loadMore,
    filteredFiles: sortedFiles,
    filterVisible,
    searchEnabled
  };
}
