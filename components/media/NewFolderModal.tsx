'use client';

import { type FormEvent, useId, useState } from 'react';

import { MAX_FOLDER_NAME_LENGTH } from '@/lib/constants';
import { isPeriodOnlyPathSegment, sanitizeName } from '@/lib/path';
import { Dialog, DialogHeader, Spinner } from './Dialog';
import { usePresence } from './hooks/usePresence';

type NewFolderModalProps = {
  open: boolean;
  onCancel: () => void;
  onConfirm: (name: string) => void | Promise<void>;
};

export function NewFolderModal({ open, ...props }: NewFolderModalProps) {
  const { shown, closing } = usePresence(open ? true : null);
  // 離場結束後整個卸載，下次開啟就是空白的表單。
  return shown ? <NewFolderForm closing={closing} {...props} /> : null;
}

function NewFolderForm({ closing, onCancel, onConfirm }: Omit<NewFolderModalProps, 'open'> & { closing: boolean }) {
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const errorId = useId();

  const sanitized = sanitizeName(value);
  const tooLong = sanitized.length > MAX_FOLDER_NAME_LENGTH;
  const error = isPeriodOnlyPathSegment(sanitized) ? '請輸入有效的資料夾名稱' : tooLong ? `資料夾名稱最多 ${MAX_FOLDER_NAME_LENGTH} 個字` : '';
  const disabled = !sanitized || Boolean(error) || submitting;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    setSubmitting(true);
    try {
      await onConfirm(sanitized);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog closing={closing} busy={submitting} placement="top" labelledBy={titleId} describedBy={descriptionId} onClose={onCancel}>
      <form className="space-y-5" onSubmit={handleSubmit}>
        <DialogHeader titleId={titleId} descriptionId={descriptionId} title="新資料夾">
          會建立在目前位置。名稱開頭加上日期（例如 2026-03-06京都賞櫻），相簿會依年份整理。
        </DialogHeader>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={inputId} className="text-sm font-medium text-surface-200">資料夾名稱</label>
            <span aria-hidden className={`text-xs tabular-nums ${tooLong ? 'text-red-300' : 'text-surface-400'}`}>{sanitized.length} / {MAX_FOLDER_NAME_LENGTH}</span>
          </div>
          <input
            id={inputId}
            name="folderName"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="2026-03-06京都賞櫻"
            autoComplete="off"
            readOnly={submitting}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
            className="field"
          />
          {error ? <p id={errorId} role="alert" className="text-sm text-red-300">{error}</p> : null}
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={submitting} className="btn btn-quiet">取消</button>
          <button type="submit" disabled={disabled} className="btn btn-primary">
            {submitting ? <Spinner /> : null}建立
          </button>
        </div>
      </form>
    </Dialog>
  );
}
