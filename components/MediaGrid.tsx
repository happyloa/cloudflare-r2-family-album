'use client';

import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { UPLOAD_INPUT_ACCEPT } from '@/lib/upload/constants';

import { parseFolderName } from '@/lib/folder-name';
import { AdminDock } from './media/AdminDock';
import { AlbumHeader, Ambient } from './media/AlbumHeader';
import { AppBar } from './media/AppBar';
import { BackToTop } from './media/BackToTop';
import { ConfirmDialog } from './media/ConfirmDialog';
import { ContextMenu, ContextMenuItem } from './media/ContextMenu';
import { MAX_ADMIN_TOKEN_LENGTH, ROOT_LABEL } from './media/constants';
import { MAX_BATCH_ITEMS, MAX_FOLDER_DEPTH } from '@/lib/constants';
import { Spinner } from './media/Dialog';
import { DropStrip } from './media/DropStrip';
import { EmptyState } from './media/EmptyState';
import { forgetFolderCovers } from './media/folderCovers';
import { FolderGrid, groupFoldersByYear } from './media/FolderGrid';
import { useAdminAuth } from './media/hooks/useAdminAuth';
import { useBucketUsage } from './media/hooks/useBucketUsage';
import { useCollapsedGroups } from './media/hooks/useCollapsedGroups';
import { useContextMenu } from './media/hooks/useContextMenu';
import { useDensity } from './media/hooks/useDensity';
import { useDialogs } from './media/hooks/useDialogs';
import { useDropUpload } from './media/hooks/useDropUpload';
import { useMediaActions } from './media/hooks/useMediaActions';
import { useMediaData } from './media/hooks/useMediaData';
import { useMediaDragDrop } from './media/hooks/useMediaDragDrop';
import { useMediaPreview } from './media/hooks/useMediaPreview';
import { useMessage } from './media/hooks/useMessage';
import { makeSelectionId, useSelection } from './media/hooks/useSelection';
import { AlertIcon, EyeIcon, FolderIcon, MoveIcon, PencilIcon, TrashIcon } from './media/icons';
import { MediaPreviewModal } from './media/MediaPreviewModal';
import { MediaControls, MediaFilters } from './media/MediaControls';
import { MediaSection } from './media/MediaSection';
import { MediaSkeleton } from './media/MediaSkeleton';
import { MessageToast } from './media/MessageToast';
import { prefersReducedMotion, sampleImage, withTileTransition } from './media/motion';
import { MovePickerModal } from './media/MovePickerModal';
import { NewFolderModal } from './media/NewFolderModal';
import { PasswordPromptModal } from './media/PasswordPromptModal';
import { RenameModal } from './media/RenameModal';
import { TrashPanel } from './media/TrashPanel';
import { DropHint, UploadCard } from './media/UploadOverlays';
import { isHeic } from '@/lib/media-name';
import { getBaseName, getDepth, getParentPath, getPathTrail } from '@/lib/path';
import { isReservedPath } from '@/lib/trash-policy';
import { MediaFile, MediaTarget } from './media/types';

const ALBUM_NAME = '我們這一家';

/** 光暈固定取最新的一張照片，切換排序或篩選時顏色不會跟著跳。 */
function newestImage(files: MediaFile[]) {
  let newest: MediaFile | undefined;
  for (const file of files) {
    if (file.type === 'image' && !isHeic(file.key) && (!newest || (file.lastModified ?? '') > (newest.lastModified ?? ''))) newest = file;
  }
  return newest?.key;
}

/**
 * MediaGrid Component: 專案核心元件
 * 整合媒體瀏覽、資料夾導覽、權限驗證、上傳、檔案操作，以及 Drive 風的多選 / 右鍵 / 拖曳上傳。
 * 訪客看到的是頂部列、標題與照片；管理動作集中在底部的 AdminDock。
 */
export function MediaGrid({ initialPrefix = '' }: { initialPrefix?: string }) {
  const { message, pushMessage } = useMessage();
  const { passwordReq, confirmReq, openPassword, confirm, closePassword, closeConfirm } = useDialogs();

  const {
    files,
    folders,
    filteredFolders,
    loading,
    loadError,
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
    loadingMore,
    loadMore,
    filteredFiles,
    searchEnabled
  } = useMediaData({ pushMessage, initialPrefix });

  const [compact, setCompact] = useDensity();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const handleContentChanged = useCallback((prefixes: string[]) => {
    forgetListings();
    forgetFolderCovers(prefixes);
  }, [forgetListings]);

  const { adminTokenRef, isAdmin, expiresAt, clearAdminSession, requestAdminToken, authorizedFetch } = useAdminAuth({
    pushMessage,
    openPassword
  });
  const usage = useBucketUsage(isAdmin, authorizedFetch);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashRevision, setTrashRevision] = useState(0);
  const refreshTrash = (prefixes: string[]) => { setTrashRevision(value => value + 1); handleContentChanged(prefixes); void loadMedia(undefined, { silent: true }); void usage.refresh(); };
  useEffect(() => { if (!isAdmin) setTrashOpen(false); }, [isAdmin]);

  const {
    handleCreateFolder,
    renameTarget,
    setRenameTarget,
    openRename,
    handleRename,
    handleMove,
    handleDelete
  } = useMediaActions({
    authorizedFetch,
    requestAdminToken,
    confirm,
    pushMessage,
    loadMedia,
    removeLocalItems,
    upsertLocalItems,
    currentPrefix,
    files,
    folders,
    onTrashChanged: () => setTrashRevision(value => value + 1),
    onContentChanged: handleContentChanged,
  });

  const { draggingItems, handleItemDragStart, handleItemDragEnd, moveDraggedItemsTo } = useMediaDragDrop({
    isAdmin,
    pushMessage,
    handleMove
  });
  const isDragging = isAdmin && draggingItems.length > 0;

  // 選取項目順序：資料夾在前、檔案在後（供範圍選取）。
  // 根目錄的資料夾依年份分組顯示，這裡用同樣的順序，範圍選取才不會選到畫面上不相鄰的項目；
  // 收合的年份看不到內容，也不能被選取。
  const oldestFirst = sortKey === 'date' && sortDir === 'asc';
  const hasSearchQuery = Boolean(searchQuery.trim());
  const [collapsedGroups, setCollapsedGroups] = useCollapsedGroups();
  const orderedIds = useMemo(() => {
    const visibleFolders = currentPrefix === ''
      ? groupFoldersByYear(filteredFolders, oldestFirst)
        .filter(([year]) => hasSearchQuery || !collapsedGroups[year])
        .flatMap(([, group]) => group)
      : filteredFolders;
    return [
      ...visibleFolders.map((folder) => makeSelectionId(folder.key, true)),
      ...filteredFiles.map((file) => makeSelectionId(file.key, false))
    ];
  }, [currentPrefix, filteredFolders, filteredFiles, oldestFirst, hasSearchQuery, collapsedGroups]);
  const selection = useSelection(orderedIds);
  const { menu, openMenu, closeMenu } = useContextMenu();

  const { dropActive, uploadStatus, uploadIssues, dismissUploadIssues, internalDragRef, handleDroppedFiles } = useDropUpload({
    currentPrefix,
    adminTokenRef,
    requestAdminToken,
    clearAdminSession,
    pushMessage,
    confirm,
    usageBytes: usage.usageBytes,
    refreshUsage: usage.refresh,
    loadMedia,
    upsertLocalItems,
    onContentChanged: handleContentChanged
  });

  const { preview, openPreview, closePreview } = useMediaPreview();
  const previewInTrash = preview.media !== null && isReservedPath(preview.media.key);
  // 使用者按過幾次重新整理；載入失敗的縮圖只在這時重試。
  const [retry, setRetry] = useState(0);
  const [moveItems, setMoveItems] = useState<MediaTarget[] | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // 切換資料夾（含瀏覽器返回）時清除選取；預覽由 useMediaPreview 在返回時關閉
  useEffect(() => {
    selection.clear();
  }, [currentPrefix]);

  // 管理模式逾時或登出後，關閉需要管理權限的對話框並清除選取，避免送出沒有密碼的請求
  useEffect(() => {
    if (isAdmin) return;
    setRenameTarget(null);
    setMoveItems(null);
    selection.clear();
    if (previewInTrash) closePreview();
  }, [isAdmin]);

  const depth = Math.min(getDepth(currentPrefix), MAX_FOLDER_DEPTH);

  const crumbs = useMemo(() => (currentPrefix
    ? [{ label: ROOT_LABEL, key: '' }, ...getPathTrail(currentPrefix).slice(0, -1).map((crumb) => ({ key: crumb.key, label: parseFolderName(crumb.label).title }))]
    : []), [currentPrefix]);
  const heading = currentPrefix ? parseFolderName(getBaseName(currentPrefix)) : { title: ALBUM_NAME, date: null };

  useEffect(() => {
    document.title = currentPrefix ? `${heading.title} - ${ALBUM_NAME}` : ALBUM_NAME;
  }, [currentPrefix, heading.title]);

  // 換資料夾後，剛才按的卡片或麵包屑已經不在畫面上；焦點交給標題，鍵盤與螢幕閱讀器才會從新的內容開始。
  const focusedPrefixRef = useRef(currentPrefix);
  useEffect(() => {
    if (focusedPrefixRef.current === currentPrefix) return;
    focusedPrefixRef.current = currentPrefix;
    if (document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true });
  }, [currentPrefix]);

  // 頁首光暈：圖片載入後取樣，換資料夾就重來。根目錄的照片彼此無關，不加光暈。
  const [ambient, setAmbient] = useState<{ prefix: string; image: string | null }>({ prefix: '', image: null });
  const ambientKey = useMemo(() => (currentPrefix ? newestImage(files) : undefined), [currentPrefix, files]);
  const handleAmbientImage = useCallback((image: HTMLImageElement) => {
    setAmbient((previous) => (previous.prefix === currentPrefix && previous.image ? previous : { prefix: currentPrefix, image: sampleImage(image) }));
  }, [currentPrefix]);

  const handleEnterFolder = (folderKey: string) => {
    if (getDepth(folderKey) > MAX_FOLDER_DEPTH) {
      pushMessage('資料夾層數最多兩層', 'error');
      return;
    }
    pushMessage('', 'info');
    setCurrentPrefix(folderKey);
  };

  const handleClearAdminToken = () => {
    selection.clear();
    clearAdminSession('已退出管理模式');
  };

  // 開啟移動目的地選擇器（單一或批次共用）
  const openMove = async (items: MediaTarget[]) => {
    if (items.length > MAX_BATCH_ITEMS) {
      pushMessage(`每批最多移動 ${MAX_BATCH_ITEMS} 個項目，請分批操作。`, 'error');
      return;
    }
    if (items.length && await requestAdminToken('請輸入管理密碼以移動項目')) setMoveItems(items);
  };

  const handleMoveConfirm = async (targetPrefix: string) => {
    // 部分批次失敗時，已移走的項目要從對話框拿掉，重試才不會因來源不存在而失敗
    const onCompleted = (moved: { key: string }[]) =>
      setMoveItems((current) => current?.filter((item) => !moved.some((done) => done.key === item.key)) ?? null);
    if (await handleMove(moveItems ?? [], targetPrefix, onCompleted)) {
      selection.clear();
      setMoveItems(null);
    }
  };

  // 右鍵 / 溢位選單：開啟（資料夾進入、檔案預覽）
  const openTarget = (target: MediaTarget) => {
    if (target.isFolder) {
      handleEnterFolder(target.key);
      return;
    }
    const file = files.find((item) => item.key === target.key);
    if (file) openPreview(file, null);
  };

  const buildContextItems = (target: MediaTarget): ContextMenuItem[] => {
    const targetId = makeSelectionId(target.key, target.isFolder);
    const useBatch = selection.selectionMode && selection.isSelected(targetId) && selection.selectedCount > 1;

    if (useBatch) {
      return [
        { label: `移動所選 (${selection.selectedCount})`, icon: <MoveIcon />, onSelect: () => void openMove(selection.selectedItems) },
        { type: 'separator' },
        {
          label: `刪除所選 (${selection.selectedCount})`,
          icon: <TrashIcon />,
          danger: true,
          onSelect: () => void handleDelete(selection.selectedItems)
        }
      ];
    }

    return [
      { label: target.isFolder ? '開啟資料夾' : '預覽', icon: target.isFolder ? <FolderIcon /> : <EyeIcon />, onSelect: () => openTarget(target) },
      { label: '重新命名', icon: <PencilIcon />, onSelect: () => void openRename(target) },
      { label: '移動', icon: <MoveIcon />, onSelect: () => void openMove([{ key: target.key, isFolder: target.isFolder }]) },
      { type: 'separator' },
      { label: '刪除', icon: <TrashIcon />, danger: true, onSelect: () => void handleDelete([{ key: target.key, isFolder: target.isFolder }]) }
    ];
  };

  // ── 鍵盤快捷鍵：Ctrl/Cmd+A 全選、Esc 清除、Delete 刪除所選 ──
  const anyModalOpen =
    Boolean(preview.media) ||
    Boolean(renameTarget) ||
    Boolean(moveItems) ||
    newFolderOpen ||
    trashOpen ||
    Boolean(passwordReq) ||
    Boolean(confirmReq) ||
    menu.open;

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // 對話框或選單已經用掉這次 Esc，不要連選取也一起清除。
      if (event.defaultPrevented || anyModalOpen || !isAdmin) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;

      if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A')) {
        if (filteredFolders.length || filteredFiles.length) {
          event.preventDefault();
          selection.selectAll();
        }
        return;
      }
      if (event.key === 'Escape' && selection.selectionMode) {
        selection.clear();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection.selectionMode) {
        event.preventDefault();
        void handleDelete(selection.selectedItems);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [anyModalOpen, isAdmin, selection, filteredFolders.length, filteredFiles.length, handleDelete]);

  const hasItems = files.length > 0 || folders.length > 0;
  const hasSearchResults = filteredFiles.length > 0 || filteredFolders.length > 0;
  const videoCount = files.filter((file) => file.type === 'video').length;
  const photoCount = files.length - videoCount;
  const counts = [
    folders.length ? `${folders.length} 本相簿` : '',
    photoCount ? `${photoCount} 張照片` : '',
    videoCount ? `${videoCount} 部影片` : ''
  ].filter(Boolean);
  // 只找到相簿時不留一個空的照片區。
  const showMediaSection = files.length > 0 && (!hasSearchQuery || filteredFiles.length > 0 || (hasSearchResults && filter !== 'all'));
  const mediaFilters = (
    <MediaFilters
      filter={filter}
      onFilterChange={(value) => withTileTransition(() => setFilter(value))}
      compact={compact}
      onCompactChange={(value) => withTileTransition(() => setCompact(value))}
    />
  );
  const showMedia = () => {
    mediaRef.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    // 焦點一起過去，下一次 Tab 才會從照片開始。
    mediaRef.current?.focus({ preventScroll: true });
  };
  const startDrag = (item: MediaTarget, event: DragEvent<HTMLElement>) => {
    internalDragRef.current = true;
    // 拖的是已選取的項目時，整批一起移動。
    const selected = selection.isSelected(makeSelectionId(item.key, item.isFolder));
    handleItemDragStart(selected ? selection.selectedItems : [item], event);
  };
  const endDrag = () => {
    internalDragRef.current = false;
    handleItemDragEnd();
  };
  const dropInto = (targetPrefix: string) => {
    internalDragRef.current = false;
    void moveDraggedItemsTo(targetPrefix);
  };
  const pickUpload = () => uploadInputRef.current?.click();

  return (
    <section aria-busy={loading}>
      <AppBar
        title={heading.title}
        crumbs={crumbs}
        titleRef={headingRef}
        isAdmin={isAdmin}
        sessionExpiresAt={expiresAt}
        refreshing={loading}
        onNavigate={setCurrentPrefix}
        onRefresh={() => { setRetry((value) => value + 1); void loadMedia(currentPrefix); }}
        onEnableAdmin={() => void requestAdminToken('請輸入管理密碼以啟用管理模式')}
      />

      {isAdmin ? (
        <AdminDock
          selectedCount={selection.selectedCount}
          selectableCount={orderedIds.length}
          usage={usage}
          uploading={uploadStatus !== null}
          canCreateFolder={depth < MAX_FOLDER_DEPTH}
          onPickUpload={pickUpload}
          onCreateFolder={() => setNewFolderOpen(true)}
          onOpenTrash={() => setTrashOpen(true)}
          onExitAdmin={handleClearAdminToken}
          onSelectAll={selection.selectAll}
          onClearSelection={selection.clear}
          onMoveSelected={() => void openMove(selection.selectedItems)}
          onRenameSelected={() => { if (selection.selectedItems[0]) void openRename(selection.selectedItems[0]); }}
          onDeleteSelected={() => void handleDelete(selection.selectedItems)}
        />
      ) : null}

      {/* 隱藏的上傳檔案 input（新增 → 上傳檔案） */}
      <input
        ref={uploadInputRef}
        type="file"
        accept={UPLOAD_INPUT_ACCEPT}
        multiple
        className="hidden"
        onChange={(event) => {
          const list = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (list.length) void handleDroppedFiles(list);
        }}
      />

      {isDragging ? (
        <DropStrip
          parentLabel={crumbs.at(-1)?.label ?? null}
          folders={filteredFolders.filter((folder) => !draggingItems.some((item) => item.key === folder.key))}
          onDrop={(key) => dropInto(key ?? getParentPath(currentPrefix))}
        />
      ) : null}

      <div className="relative isolate">
        <Ambient image={ambient.prefix === currentPrefix ? ambient.image : null} />
        <div className={`page ${isAdmin ? 'pb-32' : 'pb-20'}`}>
          <AlbumHeader ref={headingRef} title={heading.title} date={heading.date} isRoot={!currentPrefix}>
            {counts.map((text, index) => (
              <span key={text} className="flex animate-fade-in items-center gap-2.5">
                {index > 0 || heading.date ? <span className="size-[3px] rounded-full bg-surface-500" aria-hidden /> : null}
                {text}
              </span>
            ))}
            {folders.length > 0 && showMediaSection ? (
              <button type="button" className="link-btn -my-2.5 min-h-11" onClick={showMedia}>
                看照片
              </button>
            ) : null}
          </AlbumHeader>

          {loading && !hasItems ? (
            <MediaSkeleton isRootLevel={currentPrefix === ''} />
          ) : (
            <div key={currentPrefix} className={`animate-rise-in ${folders.length ? 'space-y-7' : 'space-y-4'}`}>
              {loadError ? (
                <div role="alert" className="flex flex-col gap-4 rounded-2xl bg-[#e0645c]/12 px-5 py-4 text-sm leading-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex gap-3">
                    <AlertIcon className="mt-0.5 size-5 shrink-0 text-[#f1a7a2]" />
                    <div>
                      <p className="font-medium text-surface-50">無法載入目前資料夾</p>
                      <p className="text-surface-300">{loadError}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => void loadMedia(currentPrefix)} className="btn btn-quiet">再試一次</button>
                </div>
              ) : null}

              {!loadError && !hasItems && !hasMore ? <EmptyState atMaxDepth={depth >= MAX_FOLDER_DEPTH} onUpload={isAdmin ? pickUpload : undefined} /> : null}

              {searchEnabled ? (
                <div className="space-y-3">
                  <MediaControls
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    sortKey={sortKey}
                    sortDir={sortDir}
                    onSortKeyChange={(value) => withTileTransition(() => setSortKey(value))}
                    onSortDirToggle={() => {
                      const next = sortDir === 'asc' ? 'desc' : 'asc';
                      withTileTransition(() => setSortDir(next));
                    }}
                  >
                    {folders.length || !files.length ? null : mediaFilters}
                  </MediaControls>
                  {hasMore ? (
                    <p role="status" className="text-[13px] leading-5 text-surface-300">
                      {hasSearchQuery || filter !== 'all'
                        ? (loadingMore ? '正在搜尋剩餘項目…' : '還有項目尚未載入，搜尋結果可能不完整。請按「載入更多」。')
                        : (loadingMore ? '正在載入剩餘項目…' : '還有項目尚未載入，目前只排序已載入的部分。請按「載入更多」。')}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {hasSearchQuery && hasItems && !hasSearchResults ? (
                <div className="flex flex-col items-center gap-4 py-12 text-center text-sm leading-6 text-surface-300">
                  <p role="status">{hasMore ? `目前已載入的項目沒有符合「${searchQuery.trim()}」的結果。` : `找不到符合「${searchQuery.trim()}」的資料夾或媒體檔。`}</p>
                  <button type="button" className="btn btn-quiet" onClick={() => { setSearchQuery(''); setFilter('all'); }}>顯示全部項目</button>
                </div>
              ) : null}

              <FolderGrid
                folders={filteredFolders}
                isAdmin={isAdmin}
                onEnter={handleEnterFolder}
                isRootLevel={currentPrefix === ''}
                searching={hasSearchQuery}
                oldestFirst={oldestFirst}
                collapsedGroups={collapsedGroups}
                onCollapsedGroupsChange={setCollapsedGroups}
                isDragging={isDragging}
                onDropItem={dropInto}
                onItemDragStart={(folderKey, event) => startDrag({ key: folderKey, isFolder: true }, event)}
                onItemDragEnd={endDrag}
                isSelected={selection.isSelected}
                selectionMode={selection.selectionMode}
                onItemClick={selection.handleClick}
                onToggleSelect={selection.toggle}
                onContextMenu={openMenu}
              />

              {showMediaSection ? (
                <div ref={mediaRef} tabIndex={-1} className="scroll-mt-16 outline-none">
                  <MediaSection
                    files={filteredFiles}
                    hasMore={hasMore}
                    onSelect={openPreview}
                    filter={filter}
                    compact={compact}
                    controls={folders.length ? mediaFilters : undefined}
                    searchQuery={searchQuery}
                    retry={retry}
                    isAdmin={isAdmin}
                    isSelected={selection.isSelected}
                    selectionMode={selection.selectionMode}
                    onItemClick={selection.handleClick}
                    onToggleSelect={selection.toggle}
                    onContextMenu={openMenu}
                    ambientKey={ambientKey}
                    onAmbientImage={handleAmbientImage}
                    onDragStart={(file, event) => startDrag({ key: file.key, isFolder: false }, event)}
                    onDragEnd={endDrag}
                  />
                </div>
              ) : null}

              {hasMore ? (
                <div className="flex justify-center" aria-live="polite">
                  <button type="button" onClick={loadMore} disabled={loadingMore} className="btn btn-quiet">
                    {loadingMore ? <Spinner /> : null}
                    <span>{loadingMore ? '載入中…' : '載入更多'}</span>
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <BackToTop raised={isAdmin} headingRef={headingRef} />

      <TrashPanel
        open={trashOpen && isAdmin}
        revision={trashRevision}
        authorizedFetch={authorizedFetch}
        preview={previewInTrash || !preview.media ? preview : null}
        onPreview={openPreview}
        onClosePreview={closePreview}
        onClose={() => setTrashOpen(false)}
        onChanged={refreshTrash}
        confirm={confirm}
      />

      <RenameModal target={renameTarget} onCancel={() => setRenameTarget(null)} onConfirm={handleRename} />

      <MediaPreviewModal
        media={previewInTrash ? null : preview.media}
        allFiles={filteredFiles}
        onClose={closePreview}
        triggerElement={preview.trigger}
        instantClose={preview.instant}
      />

      <MovePickerModal
        open={Boolean(moveItems)}
        items={moveItems ?? []}
        startPrefix={currentPrefix}
        maxDepth={MAX_FOLDER_DEPTH}
        onCancel={() => setMoveItems(null)}
        onConfirm={handleMoveConfirm}
      />

      <NewFolderModal
        open={newFolderOpen}
        onCancel={() => setNewFolderOpen(false)}
        onConfirm={async (name) => {
          if (await handleCreateFolder(name)) setNewFolderOpen(false);
        }}
      />

      <ContextMenu open={menu.open} x={menu.x} y={menu.y} items={menu.target ? buildContextItems(menu.target) : []} onClose={closeMenu} />

      <UploadCard status={uploadStatus} issues={uploadIssues} onDismiss={dismissUploadIssues} />
      <DropHint active={dropActive && isAdmin} targetLabel={currentPrefix ? heading.title : ROOT_LABEL} />

      <PasswordPromptModal request={passwordReq} maxLength={MAX_ADMIN_TOKEN_LENGTH} onClose={closePassword} />
      <ConfirmDialog request={confirmReq} onClose={closeConfirm} />
      <MessageToast message={message} />
    </section>
  );
}
