'use client';

import { useId } from 'react';

import { useBackdropClose } from './hooks/useBackdropClose';
import { useFocusTrap } from './hooks/useFocusTrap';
import { ConfirmRequest } from './hooks/useDialogs';

export function ConfirmDialog({
  request,
  onClose
}: {
  request: ConfirmRequest | null;
  onClose: (value: boolean) => void;
}) {
  const dialogRef = useFocusTrap<HTMLDivElement>(Boolean(request), {
    onEscape: () => onClose(false)
  });
  const titleId = useId();
  const descriptionId = useId();
  const backdrop = useBackdropClose();

  const handleCancel = () => onClose(false);

  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex min-h-screen w-screen items-center justify-center bg-surface-950/90 p-4 backdrop-blur-md animate-modal-backdrop-in"
      onMouseDown={backdrop.onMouseDown}
      onClick={(event) => {
        if (backdrop.isBackdropClick(event)) handleCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <div
        ref={dialogRef}
        className="max-h-[calc(100dvh-2rem)] w-[min(440px,92vw)] space-y-4 overflow-y-auto rounded-3xl border border-surface-700/50 bg-surface-900/95 p-6 shadow-2xl animate-modal-content-in"
      >
        <div className="space-y-2">
          <h3 id={titleId} className="text-lg font-semibold text-white">
            {request.title}
          </h3>
          <p id={descriptionId} className="text-sm leading-relaxed text-surface-300">
            {request.message}
          </p>
        </div>
        <div className="flex justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-full border border-surface-700 px-5 py-2 text-sm font-semibold text-surface-200 transition-colors hover:border-surface-500 hover:bg-surface-800 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onClose(true)}
            className={`flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white shadow-md transition-colors cursor-pointer ${
              request.danger
                ? 'bg-red-700 ring-1 ring-red-400/40 hover:bg-red-600'
                : 'bg-primary-700 ring-1 ring-primary-400/40 hover:bg-primary-600'
            }`}
          >
            <span>{request.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
