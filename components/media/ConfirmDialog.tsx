'use client';

import { useId } from 'react';

import { Dialog, DialogHeader } from './Dialog';
import type { ConfirmRequest } from './hooks/useDialogs';
import { usePresence } from './hooks/usePresence';

export function ConfirmDialog({
  request,
  onClose
}: {
  request: ConfirmRequest | null;
  onClose: (value: boolean) => void;
}) {
  const { shown, closing } = usePresence(request);
  const titleId = useId();
  const descriptionId = useId();
  if (!shown) return null;

  return (
    <Dialog closing={closing} zIndex={75} labelledBy={titleId} describedBy={descriptionId} onClose={() => onClose(false)}>
      <DialogHeader titleId={titleId} descriptionId={descriptionId} title={shown.title}>{shown.message}</DialogHeader>
      <div className="dialog-actions">
        <button type="button" onClick={() => onClose(false)} className="btn btn-quiet">取消</button>
        <button type="button" onClick={() => onClose(true)} className={`btn ${shown.danger ? 'btn-danger' : 'btn-primary'}`}>
          {shown.confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
