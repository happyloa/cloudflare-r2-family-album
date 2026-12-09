import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMediaName } from '@/lib/media-name';

import { sanitizePath } from '@/lib/path';
import { FolderItem, MediaFile, MediaResponse, MessageTone } from '../types';

type FilterOption = 'all' | 'image' | 'video';
export type SortKey = 'name' | 'date' | 'size';
export type SortDir = 'asc' | 'desc';

const PAGE_SIZE = 48;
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
function getFolderFromUrl() {
  if (typeof window === 'undefined') return '';
  return new URL(window.location.href).searchParams.get('folder') ?? '';
}

function syncFolderInUrl(prefix: string) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (prefix) url.searchParams.set('folder', prefix); else url.searchParams.delete('folder');
  window.history.pushState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

type UseMediaDataProps = {
  pushMessage: (text: string, tone: MessageTone) => void;
  initialPrefix?: string;
};

/**
 * useMediaData Hook: 媒體資料管理
 * 包含：API 資料載入、過濾、搜尋、排序、無限捲動分批渲染，以及樂觀更新用的本地 mutators。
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
    if (safePrefix === currentPrefixRef.current) return;
    currentPrefixRef.current = safePrefix;
    syncFolderInUrl(safePrefix);
    setCurrentPrefixState(safePrefix);
  }, []);
  const [filter, setFilter] = useState<FilterOption>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [paginationError, setPaginationError] = useState(false);

  // 隨時反映最新的 currentPrefix，供非同步的 loadMedia 判斷回應是否已經過期
  // （例如改名/移動/刪除後排程的背景對帳，若使用者在等待期間切換了資料夾，就不該套用）。
  const currentPrefixRef = useRef(currentPrefix);
  currentPrefixRef.current = currentPrefix;
  const loadedPrefixRef = useRef<string | null>(null);
  const nextCursorRef = useRef<string | null>(null);
  const requestSequenceRef = useRef(0);
  const requestControllerRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  // 隨時反映目前已載入的 files/folders，供背景對帳判斷「使用者原本已捲動載入多少」，
  // 不放進 loadMedia 的 useCallback 依賴（那會讓 loadMedia 每次資料變動就重建，
  // 連帶讓下面依賴 loadMedia 的 useEffect 重新觸發，變成無窮重新載入）。
  const itemsSnapshotRef = useRef<{ files: MediaFile[]; folders: FolderItem[] }>({ files: [], folders: [] });
  useEffect(() => {
    itemsSnapshotRef.current = { files, folders };
  }, [files, folders]);

  // 載入媒體列表。silent=true 時不顯示骨架，用於樂觀更新後的背景對帳。
  // 背景對帳（silent）且資料夾沒變時，會重新抓回使用者原本已捲動載入的所有分頁，
  // 不會把清單砍回第一頁；一般導覽（非 silent，或切換到別的資料夾）則一律從第一頁開始。
  const loadMedia = useCallback(
    async (prefix = currentPrefixRef.current, options: { silent?: boolean } = {}) => {
      // A delayed silent reconcile for a folder that is no longer open must not
      // abort the active request for the newly selected folder.
      if (options.silent && prefix !== currentPrefixRef.current) return;

      const isNavigation = !options.silent && prefix !== loadedPrefixRef.current;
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
          setFiles([]);
          setFolders([]);
        }
        setLoading(true);
      }

      const isReconcile = Boolean(options.silent) && prefix === currentPrefixRef.current;
      const targetCount = isReconcile
        ? itemsSnapshotRef.current.files.length + itemsSnapshotRef.current.folders.length
        : 0;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      requestControllerRef.current = controller;
      const timeoutId = controller ? window.setTimeout(() => controller.abort(), 10000) : null;

      try {
        let mergedFiles: MediaFile[] = [];
        let mergedFolders: FolderItem[] = [];
        let resolvedPrefix = prefix;
        let nextPageCursor: string | null = null;
        let cursor: string | undefined;

        do {
          const params = new URLSearchParams({
            prefix,
            limit: String(PAGE_SIZE)
          });
          if (cursor) params.set('cursor', cursor);

          const response = await fetch(`/api/media?${params.toString()}`, {
            signal: controller?.signal
          });

          if (
            requestSequence !== requestSequenceRef.current ||
            prefix !== currentPrefixRef.current
          ) {
            return;
          }
          if (!response.ok) {
            const content = response.status === 429 ? '請稍後再試，系統暫時忙碌。' : '無法載入媒體，請稍後再試。';
            pushMessage(content, 'error');
            if (!options.silent) setLoadError(content);
            return;
          }

          const data: MediaResponse = await response.json();
          // 使用者可能已經切換到別的資料夾，過期的回應（尤其是背景對帳）不套用，
          // 避免畫面被拉回已經離開的舊資料夾。
          if (requestSequence !== requestSequenceRef.current || prefix !== currentPrefixRef.current) return;

          resolvedPrefix = data.prefix;
          mergedFiles = mergeItemsByKey(mergedFiles, data.files);
          mergedFolders = mergeItemsByKey(mergedFolders, data.folders);
          nextPageCursor = data.nextCursor ?? null;
          cursor = nextPageCursor ?? undefined;
        } while (cursor && mergedFiles.length + mergedFolders.length < targetCount);

        setFiles(mergedFiles);
        setFolders(mergedFolders);
        setLoadError(null);
        nextCursorRef.current = nextPageCursor;
        setNextCursor(nextPageCursor);
        loadedPrefixRef.current = resolvedPrefix;
        if (resolvedPrefix !== currentPrefixRef.current) {
          setCurrentPrefix(resolvedPrefix);
        }
      } catch (error) {
        if (
          requestSequence !== requestSequenceRef.current ||
          prefix !== currentPrefixRef.current
        ) return;
        if (error instanceof DOMException && error.name === 'AbortError') {
          if (!options.silent) pushMessage('載入逾時，請再次嘗試或檢查網路。', 'error');
        } else if (!options.silent) {
          pushMessage('載入媒體時發生錯誤，請稍後再試。', 'error');
        } else {
          // 背景對帳失敗不打擾使用者，但至少留下紀錄方便日後排查「畫面跟 R2 對不上」的回報。
          console.warn(`[useMediaData] silent reconcile failed for prefix "${prefix}"`, error);
        }
        if (!options.silent) {
          setLoadError('無法載入這個資料夾，請檢查連線後再試一次。');
        }
      } finally {
        if (timeoutId) {
          window.clearTimeout(timeoutId);
        }
        // The prefix can change before its replacement request starts. The
        // latest request still owns the loading flag and must release it.
        if (requestSequence !== requestSequenceRef.current) return;
        if (requestControllerRef.current === controller) {
          requestControllerRef.current = null;
        }
        loadingRef.current = false;
        setLoading(false);
      }
    },
    [pushMessage]
  );

  // A prefix change always restarts from the first server page.
  useEffect(() => {
    const handlePopState = () => {
      const prefix = sanitizePath(getFolderFromUrl());
      currentPrefixRef.current = prefix;
      setCurrentPrefixState(prefix);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  useEffect(() => {
    void loadMedia(currentPrefix);
  }, [currentPrefix, loadMedia]);

  useEffect(() => {
    return () => {
      requestSequenceRef.current += 1;
      requestControllerRef.current?.abort();
      requestControllerRef.current = null;
    };
  }, []);

  // ── 樂觀更新用的本地 mutators ──
  // 從目前清單移除指定項目（移動/刪除後立即反映，再背景對帳）
  const removeLocalItems = useCallback((items: { key: string; isFolder: boolean }[]) => {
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

  // 若目前過濾選項隱藏，自動重設為 "all"
  useEffect(() => {
    if (!filterVisible && filter !== 'all') {
      setFilter('all');
    }
  }, [filterVisible, filter]);

  // 若搜尋功能停用，清空搜尋字串
  useEffect(() => {
    if (!searchEnabled && searchQuery) {
      setSearchQuery('');
    }
  }, [searchEnabled, searchQuery]);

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

  // 資料夾排序（依名稱，沿用 sortDir 方向；非名稱排序時固定遞增）
  const sortedFolders = useMemo(() => {
    const dir = sortKey === 'name' && sortDir === 'desc' ? -1 : 1;
    return [...folders].sort(
      (a, b) => nameCollator.compare(a.name || '', b.name || '') * dir
    );
  }, [folders, sortKey, sortDir]);

  const filteredFolders = useMemo(() => {
    if (!normalizedQuery) return sortedFolders;
    return sortedFolders.filter((folder) => (folder.name || '').toLowerCase().includes(normalizedQuery));
  }, [sortedFolders, normalizedQuery]);

  // Filters and sorting apply to every file loaded from the server so far.
  const hasMore = nextCursor !== null;
  const loadMore = useCallback(async () => {
    const cursor = nextCursorRef.current;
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
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    requestControllerRef.current = controller;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setPaginationError(false);

    const timeoutId = controller ? window.setTimeout(() => controller.abort(), 10000) : null;
    const params = new URLSearchParams({
      prefix,
      limit: String(PAGE_SIZE),
      cursor
    });

    try {
      const response = await fetch(`/api/media?${params.toString()}`, {
        signal: controller?.signal
      });

      if (
        requestSequence !== requestSequenceRef.current ||
        prefix !== currentPrefixRef.current
      ) {
        return;
      }

      if (!response.ok) {
        const content = response.status === 429
          ? '請稍後再試，系統暫時忙碌。'
          : '無法載入更多媒體，請稍後再試。';
        pushMessage(content, 'error');
        setPaginationError(true);
        return;
      }

      const data: MediaResponse = await response.json();
      if (requestSequence !== requestSequenceRef.current || prefix !== currentPrefixRef.current) return;
      const nextPageCursor = data.nextCursor ?? null;
      if (nextPageCursor === cursor) {
        setPaginationError(true);
        pushMessage('伺服器回傳重複分頁，請重新整理後再試。', 'error');
        return;
      }
      setFiles((current) => mergeItemsByKey(current, data.files));
      setFolders((current) => mergeItemsByKey(current, data.folders));
      nextCursorRef.current = nextPageCursor;
      setNextCursor(nextPageCursor);
    } catch (error) {
      if (
        requestSequence !== requestSequenceRef.current ||
        prefix !== currentPrefixRef.current
      ) return;
      setPaginationError(true);
      pushMessage('載入更多媒體時發生錯誤或逾時，請再試一次。', 'error');
    } finally {
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
      if (
        requestSequence !== requestSequenceRef.current ||
        prefix !== currentPrefixRef.current
      ) return;
      if (requestControllerRef.current === controller) {
        requestControllerRef.current = null;
      }
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [pushMessage]);

  useEffect(() => { setPaginationError(false); }, [currentPrefix, searchQuery, filter]);

  // 搜尋或切換類型時補齊目前資料夾的分頁，避免把未載入項目誤報為沒有結果。
  useEffect(() => {
    if ((!searchQuery.trim() && filter === 'all') || !hasMore || loading || loadingMore || paginationError) return;
    const timer = window.setTimeout(() => void loadMore(), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery, filter, hasMore, loading, loadingMore, paginationError, loadMore, nextCursor]);

  // Server cursor pagination appends each loaded page to the local listing.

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
