import { useState } from "react";
import { MAX_BATCH_ITEMS, MAX_FOLDER_DEPTH, MAX_MOVE_ITEMS_PER_REQUEST, MAX_TRASH_ITEMS_PER_REQUEST } from '@/lib/constants';

import { getMediaName } from '@/lib/media-name';
import { getBaseName, getDepth, getParentPath, normalizePath } from '@/lib/path';
import { jsonRequest } from "../request";
import { AuthorizedFetch, FolderItem, MediaFile, MediaTarget, MessageTone } from "../types";
import type { ConfirmFn } from './useDialogs';

type UseMediaActionsProps = {
  authorizedFetch: AuthorizedFetch;
  requestAdminToken: (promptMessage?: string) => Promise<boolean>;
  confirm: ConfirmFn;
  pushMessage: (text: string, tone: MessageTone) => void;
  loadMedia: (prefix?: string, options?: { silent?: boolean }) => Promise<void>;
  removeLocalItems: (items: MediaTarget[]) => void;
  upsertLocalItems: (items: { files?: MediaFile[]; folders?: FolderItem[]; prefix?: string }) => void;
  currentPrefix: string;
  /** 目前資料夾的完整清單，移動或刪除失敗時用來把項目放回畫面。 */
  files: MediaFile[];
  folders: FolderItem[];
  onTrashChanged?: () => void;
  /** 這些資料夾的內容可能變了，封面與記住的清單要重讀。 */
  onContentChanged?: (prefixes: string[]) => void;
};

// 依 HTTP 狀態碼給出更明確的失敗訊息；401 通常代表管理 session 已逾時。
// completedKeys 是批次移動做到一半才失敗時，伺服器回報已經搬完的項目。
async function readActionFailure(response: Response, fallback: string): Promise<{ reason: string; completedKeys: unknown[] }> {
  if (response.status === 401) return { reason: "管理模式已逾時，請重新輸入密碼後再試一次。", completedKeys: [] };
  if (response.status === 429) return { reason: "操作過於頻繁，請稍後再試。", completedKeys: [] };
  const body = await response.json().catch(() => null) as { error?: unknown; completedKeys?: unknown } | null;
  return {
    reason: typeof body?.error === 'string' ? body.error : fallback,
    completedKeys: Array.isArray(body?.completedKeys) ? body.completedKeys : [],
  };
}

function describeDeletion(items: MediaTarget[], fileCount: number, folderCount: number) {
  const folderNotice = "資料夾內容會移到上一層（不會被刪除），資料夾移除後無法還原。";
  if (items.length === 1) {
    const [{ key, isFolder }] = items;
    return isFolder
      ? `移除資料夾「${getBaseName(key)}」？${folderNotice}`
      : `將「${getMediaName(key)}」移入垃圾桶？保留期內可從垃圾桶還原。`;
  }
  if (fileCount === 0) return `將移除 ${folderCount} 個資料夾？${folderNotice}`;
  return `將 ${fileCount} 個媒體移入垃圾桶？保留期內可從垃圾桶還原。${folderCount ? `另外移除 ${folderCount} 個資料夾，${folderNotice}` : ''}`;
}

// 伺服器實際採用的名稱（撞名時會加編號）；檔案要去掉上傳識別碼，才是使用者看到的名稱。
function readConfirmedRename(data: unknown): string | null {
  const body = data as { folder?: { name?: unknown }; media?: { key?: unknown } } | null;
  if (typeof body?.folder?.name === "string") return body.folder.name;
  return typeof body?.media?.key === "string" ? getMediaName(body.media.key) : null;
}

/**
 * useMediaActions Hook: 媒體與資料夾操作邏輯
 * 移動與刪除採樂觀更新：先調整本地清單再送出請求，失敗時把項目放回畫面，再重新載入清單對帳。
 */
export function useMediaActions({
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
  onTrashChanged,
  onContentChanged,
}: UseMediaActionsProps) {
  const [renameTarget, setRenameTarget] = useState<MediaTarget | null>(null);
  // 不指定資料夾：等待期間換了資料夾時，要對帳的是現在開著的那一個。
  const refreshListing = () => loadMedia(undefined, { silent: true });
  const exceedsBatchLimit = (items: MediaTarget[], action: string) => {
    if (items.length <= MAX_BATCH_ITEMS) return false;
    pushMessage(`每批最多${action} ${MAX_BATCH_ITEMS} 個項目，請分批操作。`, "error");
    return true;
  };

  // 建立新資料夾（回傳是否成功，供對話框決定是否關閉）
  const handleCreateFolder = async (name: string): Promise<boolean> => {
    const allowed = await requestAdminToken("請輸入管理密碼以建立資料夾");
    if (!allowed) return false;

    // 名稱已由 NewFolderModal 清理並檢查，伺服器也會再驗證。
    // 對話框開著時仍可能按返回鍵換資料夾，所以層數要在這裡看。
    const nextDepth = getDepth(currentPrefix) + 1;
    if (nextDepth > MAX_FOLDER_DEPTH) {
      pushMessage("資料夾層數最多兩層，無法在此建立新資料夾", "error");
      return false;
    }

    try {
      const response = await authorizedFetch("/api/media", jsonRequest("POST", {
        action: "create-folder",
        name,
        prefix: currentPrefix,
      }));

      if (!response.ok) {
        pushMessage((await readActionFailure(response, "建立資料夾失敗")).reason, "error");
        return false;
      }

      pushMessage("已建立新資料夾", "success");
      const data = (await response.json().catch(() => null)) as { folder?: FolderItem } | null;
      await refreshListing();
      if (data?.folder && typeof data.folder.key === 'string' && typeof data.folder.name === 'string') {
        upsertLocalItems({ folders: [data.folder], prefix: currentPrefix });
      }
      return true;
    } catch {
      pushMessage("建立資料夾時發生錯誤，請稍後再試。", "error");
      return false;
    }
  };

  const openRename = async (target: MediaTarget) => {
    if (await requestAdminToken("請輸入管理密碼以重新命名")) setRenameTarget(target);
  };

  const handleRename = async (newName: string) => {
    if (!renameTarget || !newName) return;
    try {
      const response = await authorizedFetch("/api/media", jsonRequest("PATCH", { action: "rename", ...renameTarget, newName }));
      if (!response.ok) {
        pushMessage((await readActionFailure(response, "重新命名失敗，請稍後再試")).reason, "error");
        await refreshListing();
        return;
      }

      const confirmedRename = readConfirmedRename(await response.json().catch(() => null));
      onContentChanged?.([renameTarget.isFolder ? renameTarget.key : currentPrefix]);
      // 更新 key 與 URL 後才關閉對話框，避免立即預覽時仍拿到舊網址。
      await refreshListing();
      setRenameTarget(null);
      if (!confirmedRename) {
        pushMessage("重新命名完成，但伺服器回傳資料不完整；已重新整理清單。", "info");
      } else {
        pushMessage(confirmedRename !== newName ? `已更新名稱為「${confirmedRename}」` : "已更新名稱", "success");
      }
    } catch {
      pushMessage("重新命名時發生錯誤，請稍後再試。", "error");
      await refreshListing();
    }
  };

  // 移動與刪除共用：先從畫面拿掉，再分批送出。中途失敗就停下，把還沒確認的項目放回畫面，再重新讀取清單對帳。
  const sendInBatches = async (items: MediaTarget[], { method, batchSize, buildBody, changedPrefixes, doneLabel, rejected, interrupted, onCompleted }: {
    method: 'PATCH' | 'DELETE';
    batchSize: number;
    buildBody: (batch: MediaTarget[]) => object;
    /** 除了項目本身的資料夾，還有哪些資料夾的內容會變。 */
    changedPrefixes: string[];
    doneLabel: string;
    rejected: string;
    interrupted: string;
    onCompleted?: (done: MediaTarget[]) => void;
  }): Promise<boolean> => {
    const pending = new Set(items.map((item) => item.key));
    const markDone = (done: MediaTarget[]) => {
      if (!done.length) return;
      for (const item of done) pending.delete(item.key);
      onCompleted?.(done);
    };
    const fail = async (reason: string) => {
      const doneCount = items.length - pending.size;
      pushMessage(`${doneCount ? `先前已${doneLabel} ${doneCount} 個項目。` : ''}${reason}`, "error");
      upsertLocalItems({
        files: files.filter((file) => pending.has(file.key)),
        folders: folders.filter((folder) => pending.has(folder.key)),
        prefix: currentPrefix,
      });
      await refreshListing();
      return false;
    };

    removeLocalItems(items);
    for (let offset = 0; offset < items.length; offset += batchSize) {
      const batch = items.slice(offset, offset + batchSize);
      // 失敗時伺服器也可能已經做了一部分，記住的清單與封面一樣要重讀。
      const markChanged = () => onContentChanged?.([...changedPrefixes, ...batch.filter((item) => item.isFolder).map((item) => item.key)]);
      let response: Response;
      try {
        response = await authorizedFetch("/api/media", jsonRequest(method, buildBody(batch)));
      } catch {
        markChanged();
        return fail(interrupted);
      }
      if (!response.ok) {
        const { reason, completedKeys } = await readActionFailure(response, rejected);
        markDone(batch.filter((item) => completedKeys.includes(item.key)));
        markChanged();
        return fail(reason);
      }
      markDone(batch);
      markChanged();
    }
    return true;
  };

  // 單筆、批次與拖曳共用同一個移動流程。
  // onCompleted 會收到確定已移走的項目，讓呼叫端在部分失敗時更新待移動清單。
  const handleMove = async (
    items: MediaTarget[],
    targetPrefix: string,
    onCompleted?: (moved: MediaTarget[]) => void,
  ): Promise<boolean> => {
    if (items.length === 0 || exceedsBatchLimit(items, "移動")) return false;
    const normalizedTargetPrefix = normalizePath(targetPrefix);
    const movableItems = items.filter((item) => getParentPath(item.key) !== normalizedTargetPrefix);
    const skippedCount = items.length - movableItems.length;

    if (movableItems.length === 0) {
      pushMessage("所選項目都已在目標資料夾，未移動。", "info");
      return true;
    }

    // 只移除真的會離開目前資料夾的項目；同資料夾 no-op 必須留在畫面上。
    const moved = await sendInBatches(movableItems, {
      method: "PATCH",
      batchSize: MAX_MOVE_ITEMS_PER_REQUEST,
      buildBody: (batch) => ({ action: "batch-move", items: batch, targetPrefix: normalizedTargetPrefix }),
      changedPrefixes: [currentPrefix, normalizedTargetPrefix],
      doneLabel: "移動",
      rejected: "移動失敗，請稍後再試。",
      interrupted: "移動時發生錯誤，請重新整理清單確認結果。",
      onCompleted,
    });
    if (!moved) return false;

    pushMessage(
      skippedCount > 0
        ? `已移動 ${movableItems.length} 個項目；略過 ${skippedCount} 個已在目標資料夾的項目。`
        : `已移動 ${movableItems.length} 個項目`,
      skippedCount > 0 ? "info" : "success",
    );
    void refreshListing();
    return true;
  };

  // 確認後立即送出：媒體移入垃圾桶（保留期內可還原），資料夾解散後內容上移一層。
  const handleDelete = async (items: MediaTarget[]) => {
    if (items.length === 0 || exceedsBatchLimit(items, "刪除")) return;
    if (!(await requestAdminToken("請輸入管理密碼以刪除項目"))) return;

    const folderCount = items.filter((item) => item.isFolder).length;
    const fileCount = items.length - folderCount;
    if (!(await confirm({
      title: "刪除項目",
      message: describeDeletion(items, fileCount, folderCount),
      confirmLabel: fileCount === 0 ? "移除資料夾" : "刪除",
      danger: true,
    }))) return;

    const deleted = await sendInBatches(items, {
      method: "DELETE",
      batchSize: MAX_TRASH_ITEMS_PER_REQUEST,
      buildBody: (batch) => ({ action: "batch-delete", items: batch }),
      changedPrefixes: [currentPrefix],
      doneLabel: "處理",
      rejected: "刪除失敗，請稍後再試。",
      interrupted: "刪除時發生錯誤，請重新整理清單確認結果。",
    });
    onTrashChanged?.();
    if (!deleted) return;

    pushMessage(
      fileCount === 0
        ? "已移除資料夾，內容已移到上一層"
        : `已將 ${fileCount} 個媒體移入垃圾桶${folderCount ? "，並移除資料夾" : ""}`,
      "success",
    );
    void refreshListing();
  };

  return {
    handleCreateFolder,
    renameTarget,
    setRenameTarget,
    openRename,
    handleRename,
    handleMove,
    handleDelete,
  };
}
