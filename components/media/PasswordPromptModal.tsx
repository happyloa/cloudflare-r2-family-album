'use client';

import { type FormEvent, useId, useRef, useState } from 'react';

import { Dialog, DialogHeader, Spinner } from './Dialog';
import { EyeIcon, EyeOffIcon } from './icons';
import type { PasswordRequest } from './hooks/useDialogs';
import { usePresence } from './hooks/usePresence';

type PasswordPromptModalProps = {
  request: PasswordRequest | null;
  maxLength: number;
  onClose: (value: boolean) => void;
};

export function PasswordPromptModal({ request, ...props }: PasswordPromptModalProps) {
  const { shown, closing } = usePresence(request);
  // 離場結束後整個卸載，輸入過的密碼不會留在下一次的對話框。
  return shown ? <PasswordForm request={shown} closing={closing} {...props} /> : null;
}

function PasswordForm({ request, closing, maxLength, onClose }: PasswordPromptModalProps & { request: PasswordRequest; closing: boolean }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const errorId = useId();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const failure = await request.onSubmit(trimmed);
      if (failure === null) {
        onClose(true);
        return;
      }
      setError(failure);
      inputRef.current?.select();
    } catch {
      setError('驗證時發生錯誤，請稍後再試。');
    }
    setSubmitting(false);
  };

  return (
    <Dialog closing={closing} busy={submitting} placement="top" labelledBy={titleId} describedBy={descriptionId} onClose={() => onClose(false)}>
      <form className="space-y-5" onSubmit={handleSubmit}>
        <DialogHeader titleId={titleId} descriptionId={descriptionId} title="需要管理密碼">{request.message}</DialogHeader>
        <div className="space-y-2">
          <label htmlFor={inputId} className="block text-sm font-medium text-surface-200">管理密碼</label>
          <div className={`relative ${error ? 'animate-shake' : ''}`}>
            <input
              ref={inputRef}
              id={inputId}
              name="adminPassword"
              type={revealed ? 'text' : 'password'}
              maxLength={maxLength}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError('');
              }}
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              readOnly={submitting}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
              className="field pr-12"
            />
            <button
              type="button"
              onClick={() => setRevealed(current => !current)}
              aria-label={revealed ? '隱藏輸入內容' : '顯示輸入內容'}
              className="icon-btn absolute inset-y-0 right-1 my-auto size-10"
            >
              {revealed ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          {error ? <p id={errorId} role="alert" className="text-sm text-red-300">{error}</p> : null}
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={() => onClose(false)} disabled={submitting} className="btn btn-quiet">取消</button>
          <button type="submit" disabled={submitting || !value.trim()} className="btn btn-primary">
            {submitting ? <Spinner /> : null}確認
          </button>
        </div>
      </form>
    </Dialog>
  );
}
