import { useCallback, useEffect, useRef, useState } from 'react';

import { needsLocationWarning, uploadBytes, fetchUploadLimits, prepareUploadFiles, uploadFiles, UploadRequestError, type UploadResult } from '@/lib/upload/client';
import {
  getSizeLimitByMime,
  isAllowedMediaMime,
  type UploadLimits,
} from '@/lib/upload/constants';

import { BUCKET_LIMIT_BYTES } from '@/lib/constants';
import { MediaFile, MessageTone } from '../types';
import type { ConfirmFn } from './useDialogs';

export type UploadStatus = {
  phase: 'preparing' | 'uploading' | 'finishing';
  count: number;
  /** 0–100；無法計算時為 null。 */
  progress: number | null;
  prefix: string;
};
export type UploadIssue = { name: string; error: string };
export type UploadIssues = { items: (UploadIssue & { id: number })[]; /** 有檔案沒通過檢查時，伺服器整批都不收。 */ rejected: boolean };
const NO_ISSUES: UploadIssues = { items: [], rejected: false };
// 同一批可能有同名檔案，用順序當 id。
const listIssues = (items: UploadIssue[], rejected: boolean): UploadIssues => ({ items: items.map((item, id) => ({ ...item, id })), rejected });

// 整批被拒時列出前幾個未通過檢查的檔案與原因，使用者才知道要拿掉哪個檔案。
function describeUploadFailure(response: UploadResult) {
  if (response.status === 401) return '管理模式已逾時，請重新輸入密碼後再試一次。';
  if (response.details.length > 0) {
    const listed = response.details.slice(0, 2).map((detail) => `${detail.name}（${detail.error}）`).join('、');
    const more = response.details.length > 2 ? ` 等 ${response.details.length} 個檔案` : '';
    return `上傳失敗，請移除未通過檢查的檔案後再試：${listed}${more}`;
  }
  return response.error ? `上傳失敗：${response.error}` : '上傳失敗，請稍後再試。';
}

// 登入前呼叫時 usageBytes 還是 null，上傳確認前補抓一次目前用量；抓不到就不擋。
async function fetchCurrentUsage(adminToken: string): Promise<number | null> {
  try {
    const response = await fetch('/api/media/usage', {
      headers: { 'x-admin-token': adminToken },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { totalBytes?: unknown };
    return typeof data.totalBytes === 'number' && Number.isFinite(data.totalBytes) && data.totalBytes >= 0 ? data.totalBytes : null;
  } catch {
    return null;
  }
}

type UseDropUploadProps = {
  currentPrefix: string;
  adminTokenRef: { current: string };
  requestAdminToken: (promptMessage?: string) => Promise<boolean>;
  clearAdminSession: () => void;
  pushMessage: (text: string, tone: MessageTone) => void;
  confirm: ConfirmFn;
  usageBytes: number | null;
  refreshUsage: (force?: boolean) => void | Promise<void>;
  loadMedia: (prefix?: string, options?: { silent?: boolean }) => Promise<void>;
  upsertLocalItems: (items: { files?: MediaFile[]; prefix?: string }) => void;
  onContentChanged?: (prefixes: string[]) => void;
};

/**
 * useDropUpload Hook: 把檔案拖到頁面任意處即上傳，並提供拖放提示與上傳進度卡片所需狀態。
 * - internalDragRef：站內媒體/資料夾拖曳期間設為 true，避免誤判為外部拖檔
 * - handleDroppedFiles：也供「＋ 新增 → 上傳檔案」的隱藏 input 重用
 */
export function useDropUpload({
  currentPrefix,
  adminTokenRef,
  requestAdminToken,
  clearAdminSession,
  pushMessage,
  confirm,
  usageBytes,
  refreshUsage,
  loadMedia,
  upsertLocalItems,
  onContentChanged
}: UseDropUploadProps) {
  const [dropActive, setDropActive] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus | null>(null);
  const [uploadIssues, setUploadIssues] = useState<UploadIssues>(NO_ISSUES);
  const dragCounter = useRef(0);
  const internalDragRef = useRef(false);
  const uploadInFlightRef = useRef(false);

  const handleDroppedFiles = useCallback(
    async (dropped: File[]) => {
      if (uploadInFlightRef.current) {
        pushMessage('正在處理上傳，請稍候。', 'info');
        return;
      }

      const selected = dropped.filter((file) => isAllowedMediaMime(file.type));
      const unsupported = dropped.length - selected.length;
      if (selected.length === 0) {
        pushMessage('僅接受 JPEG、PNG、WebP、GIF、AVIF、HEIC、MP4、WebM 或 MOV 檔案。', 'error');
        return;
      }

      uploadInFlightRef.current = true;
      setUploadIssues(NO_ISSUES);
      try {
        const allowed = await requestAdminToken('請輸入管理密碼以上傳');
        if (!allowed) return;

        let limits: UploadLimits;
        try {
          limits = await fetchUploadLimits(adminTokenRef.current, clearAdminSession);
        } catch (error) {
          pushMessage(error instanceof UploadRequestError ? error.message : '無法取得目前上傳限制，請稍後再試。', 'error');
          return;
        }

        const fitsSizeLimit = (file: File) => {
          const limit = getSizeLimitByMime(file.type, limits);
          return typeof limit === 'number' && file.size <= limit;
        };
        // 避免在瀏覽器一次解碼過多圖片。
        if (selected.length > limits.maxFileCount) {
          pushMessage(`檔案數量超過上限 ${limits.maxFileCount} 個，請分批上傳。`, 'error');
          return;
        }

        if (await needsLocationWarning(selected)) {
          const proceed = await confirm({
            title: '檔案可能含有拍攝位置',
            message: '部分檔案會保留原始資訊。相簿公開，其他人下載後也可能看到拍攝位置。確定要上傳嗎？',
            confirmLabel: '仍要上傳',
            danger: true,
          });
          if (!proceed) return;
        }

        // 伺服器檢查的是實際收到的檔案，所以先壓縮，再用壓縮後的大小檢查單檔、總量與容量。
        const uploadPrefix = currentPrefix;
        setUploadStatus({ phase: 'preparing', count: selected.length, progress: null, prefix: uploadPrefix });
        const prepared = await prepareUploadFiles(selected);

        const within = prepared.filter(fitsSizeLimit);
        const oversized = prepared.length - within.length;
        if (within.length === 0) {
          pushMessage('檔案皆超過目前大小上限，請調整後再上傳。', 'error');
          return;
        }

        const totalSize = within.reduce((sum, file) => sum + file.size, 0);
        if (totalSize > limits.maxTotalSizeMB * 1024 * 1024) {
          pushMessage(`總容量超過 ${limits.maxTotalSizeMB}MB，請分批上傳。`, 'error');
          return;
        }

        const knownUsage = usageBytes ?? await fetchCurrentUsage(adminTokenRef.current);
        const overLimit = knownUsage !== null && knownUsage + within.reduce((n, file) => n + uploadBytes(file), 0) > BUCKET_LIMIT_BYTES;
        if (overLimit) {
          const ok = await confirm({
            title: '上傳後將超過容量上限',
            message: '目前已使用容量加上這批檔案後將超過 10GB，確定仍要上傳嗎？',
            confirmLabel: '仍要上傳',
            danger: true
          });
          if (!ok) return;
        }

        const report = (progress: number | null) =>
          // 檔案送完後伺服器還要寫入 R2，進度停在 100% 會像當掉。
          setUploadStatus({ phase: progress === 100 ? 'finishing' : 'uploading', count: within.length, progress, prefix: uploadPrefix });
        report(0);
        let response: UploadResult;
        try {
          response = await uploadFiles({
            files: within,
            path: uploadPrefix,
            adminToken: adminTokenRef.current,
            onUnauthorized: clearAdminSession,
            onProgress: report
          });
        } catch (error) {
          // 連線中斷或逾時時，伺服器可能已寫入部分檔案，先重抓清單與容量對帳。
          onContentChanged?.([uploadPrefix]);
          try { await loadMedia(uploadPrefix, { silent: true }); } catch { /* 保留下面的上傳錯誤訊息。 */ }
          void refreshUsage();
          pushMessage(error instanceof UploadRequestError ? error.message : '上傳時發生錯誤，請稍後再試。', 'error');
          return;
        }

        // 伺服器只在整批拒收或全部寫入失敗時回錯誤狀態。
        if (!response.ok) {
          setUploadIssues(listIssues(response.details, true));
          pushMessage(describeUploadFailure(response), 'error');
          return;
        }
        onContentChanged?.([uploadPrefix]);

        await loadMedia(uploadPrefix, { silent: true });
        upsertLocalItems({ files: response.media, prefix: uploadPrefix });
        // 容量統計可能比清單更新慢；觸發刷新即可，不讓上傳覆蓋層為此持續卡住。
        void refreshUsage();

        // 部分檔案寫入失敗時仍是成功狀態，要以伺服器回傳的 media 計算成功數。
        const uploadedCount = response.media.length;
        const remainingCount = within.length - uploadedCount;
        const skippedParts = [
          oversized > 0 ? `略過 ${oversized} 個過大檔案` : '',
          unsupported > 0 ? `略過 ${unsupported} 個不支援檔案` : ''
        ].filter(Boolean);
        const skippedSuffix = skippedParts.length > 0 ? `（${skippedParts.join('；')}）` : '';

        if (uploadedCount === 0) {
          pushMessage('伺服器的回應格式不符，已重新整理清單與容量，請確認檔案是否出現。', 'error');
          return;
        }

        if (remainingCount > 0) {
          setUploadIssues(listIssues(response.failures, false));
          const failedNames = response.failures.slice(0, 2).map((failure) => failure.name).join('、');
          const failedSuffix = failedNames ? `（${failedNames}${response.failures.length > 2 ? ' 等' : ''}）` : '';
          pushMessage(
            `已上傳 ${uploadedCount} 個檔案，另有 ${remainingCount} 個未完成${failedSuffix}；已重新整理清單與容量。${skippedSuffix}`,
            'info'
          );
          return;
        }

        pushMessage(`已上傳 ${uploadedCount} 個檔案${skippedSuffix}`, 'success');
      } catch (error) {
        pushMessage(error instanceof UploadRequestError ? error.message : '上傳時發生錯誤，請稍後再試。', 'error');
      } finally {
        uploadInFlightRef.current = false;
        setUploadStatus(null);
      }
    },
    [currentPrefix, adminTokenRef, requestAdminToken, clearAdminSession, pushMessage, confirm, usageBytes, refreshUsage, loadMedia, upsertLocalItems, onContentChanged]
  );

  const uploading = uploadStatus !== null;
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [uploading]);

  useEffect(() => {
    // 只接受「從外部拖入的檔案」：必須帶 Files 型別，且非站內拖曳
    const isExternalFileDrag = (event: DragEvent) =>
      !internalDragRef.current && Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (event: DragEvent) => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      dragCounter.current += 1;
      setDropActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent) => {
      if (!isExternalFileDrag(event)) return;
      dragCounter.current -= 1;
      if (dragCounter.current <= 0) {
        dragCounter.current = 0;
        setDropActive(false);
      }
    };
    const onDrop = (event: DragEvent) => {
      dragCounter.current = 0;
      setDropActive(false);
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      const list = event.dataTransfer ? Array.from(event.dataTransfer.files) : [];
      if (list.length) void handleDroppedFiles(list);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleDroppedFiles]);

  const dismissUploadIssues = useCallback(() => setUploadIssues(NO_ISSUES), []);

  return { dropActive, uploadStatus, uploadIssues, dismissUploadIssues, internalDragRef, handleDroppedFiles };
}
