'use client';

import { type FormEvent, useEffect, useId, useRef, useState } from 'react';

import { MAX_FILE_NAME_LENGTH, MAX_FOLDER_NAME_LENGTH } from '@/lib/constants';
import { getMediaName } from '@/lib/media-name';
import { getBaseName, isPeriodOnlyPathSegment, sanitizeName } from '@/lib/path';
import { Dialog, DialogHeader, Spinner } from './Dialog';
import { usePresence } from './hooks/usePresence';
import type { MediaTarget } from './types';

type RenameModalProps = {
  target: MediaTarget | null;
  onCancel: () => void;
  onConfirm: (newName: string) => Promise<void>;
};

export function RenameModal({ target, ...props }: RenameModalProps) {
  const { shown, closing } = usePresence(target);
  // 以 key 區分對象，換項目時整個重新掛載，輸入內容不會沿用。
  return shown ? <RenameForm key={shown.key} target={shown} closing={closing} {...props} /> : null;
}

function splitName(target: MediaTarget) {
  const currentName = target.isFolder ? getBaseName(target.key) : getMediaName(target.key);
  const extensionIndex = target.isFolder ? -1 : currentName.lastIndexOf('.');
  return extensionIndex > -1
    ? { currentName, baseName: currentName.slice(0, extensionIndex), extension: currentName.slice(extensionIndex) }
    : { currentName, baseName: currentName, extension: '' };
}

function validate(sanitized: string, target: MediaTarget, extension: string) {
  if (!sanitized) return '名稱不能為空';
  if (target.isFolder && sanitized.length > MAX_FOLDER_NAME_LENGTH) return `資料夾名稱最多 ${MAX_FOLDER_NAME_LENGTH} 個字`;
  if (target.isFolder && isPeriodOnlyPathSegment(sanitized)) return '請輸入有效的資料夾名稱';
  if (isPeriodOnlyPathSegment(sanitized) || (!target.isFolder && sanitized.length + extension.length > MAX_FILE_NAME_LENGTH)) {
    return `請輸入有效的名稱，檔案名稱最多 ${MAX_FILE_NAME_LENGTH} 個字元。`;
  }
  return '';
}

function RenameForm({ target, closing, onCancel, onConfirm }: RenameModalProps & { target: MediaTarget; closing: boolean }) {
  const { currentName, baseName, extension } = splitName(target);
  const [inputValue, setInputValue] = useState(baseName);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const sanitized = sanitizeName(inputValue);
  const error = validate(sanitized, target, extension);
  // 名稱沒變時只停用按鈕，不當成錯誤：對話框一打開就是這個狀態。
  const disabled = Boolean(error) || sanitized === baseName || submitting;
  const cleaned = !error && sanitized !== inputValue.trim();

  useEffect(() => { inputRef.current?.select(); }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    setSubmitting(true);
    try {
      await onConfirm(`${sanitized}${extension}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog closing={closing} busy={submitting} placement="top" size="md" labelledBy={titleId} describedBy={descriptionId} onClose={onCancel}>
      <form className="space-y-5" onSubmit={handleSubmit}>
        <DialogHeader titleId={titleId} descriptionId={descriptionId} title="重新命名">
          <span className="break-all">{currentName || target.key}</span>
        </DialogHeader>
        <div className="space-y-2">
          <label className="block text-sm font-medium text-surface-200" htmlFor={inputId}>新名稱</label>
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              id={inputId}
              name="newName"
              className="field"
              style={extension ? { paddingRight: `${extension.length + 2.5}ch` } : undefined}
              inputMode="text"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              readOnly={submitting}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : hintId}
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
            />
            {extension ? <span className="pointer-events-none absolute right-4 text-sm text-surface-400" aria-hidden>{extension}</span> : null}
          </div>
          {error ? (
            <p id={errorId} role="alert" className="text-sm text-red-300">{error}</p>
          ) : (
            <p id={hintId} className="text-xs leading-relaxed break-all text-surface-400">
              {submitting
                ? '正在處理，內容較多時需要幾秒。'
                : cleaned
                  ? `儲存為「${sanitized}${extension}」`
                  : <>不能使用 {'< > : " / \\ | ? *'}{target.isFolder ? `，最多 ${MAX_FOLDER_NAME_LENGTH} 個字` : `，副檔名 ${extension || '（無）'} 不變`}</>}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onCancel} disabled={submitting}>取消</button>
          <button className="btn btn-primary" type="submit" disabled={disabled}>
            {submitting ? <Spinner /> : null}確認
          </button>
        </div>
      </form>
    </Dialog>
  );
}
