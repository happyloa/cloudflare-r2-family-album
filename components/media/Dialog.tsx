'use client';

import type { ReactNode, RefObject } from 'react';

import { useBackdropClose } from './hooks/useBackdropClose';
import { useFocusTrap } from './hooks/useFocusTrap';

const PANEL_SIZES = {
  sm: 'sm:w-[420px]',
  md: 'sm:w-[480px]',
  xl: 'sm:w-[min(1120px,92vw)]',
} as const;

/**
 * Dialog: 所有對話框共用的外殼，負責遮罩、焦點、Escape 與進出場。
 * 手機上 sheet 從底部升起；含輸入框的對話框用 top，避開螢幕鍵盤。桌面一律置中。
 */
export function Dialog({
  closing = false,
  busy = false,
  placement = 'sheet',
  size = 'sm',
  zIndex = 70,
  labelledBy,
  describedBy,
  initialFocus,
  onClose,
  children
}: {
  /** 離場動畫播放中：焦點已交還，內容只供顯示。 */
  closing?: boolean;
  /** 處理中：Escape 與點遮罩都不關閉。 */
  busy?: boolean;
  placement?: 'sheet' | 'top';
  size?: keyof typeof PANEL_SIZES;
  zIndex?: number;
  labelledBy: string;
  describedBy?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const requestClose = () => { if (!busy && !closing) onClose(); };
  const panelRef = useFocusTrap<HTMLDivElement>(!closing, { onEscape: requestClose, initialFocus });
  const backdrop = useBackdropClose();

  return (
    <div
      role="presentation"
      className={`dialog-root dialog-${placement}`}
      data-closing={closing || undefined}
      inert={closing}
      style={{ zIndex }}
      onMouseDown={backdrop.onMouseDown}
      onClick={(event) => {
        if (backdrop.isBackdropClick(event)) requestClose();
      }}
    >
      <div
        ref={panelRef}
        role={closing ? undefined : 'dialog'}
        aria-modal={closing ? undefined : true}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={busy}
        className={`dialog-panel ${PANEL_SIZES[size]}`}
      >
        {children}
      </div>
    </div>
  );
}

/** 對話框的標題區，標題與說明的 id 供 aria 屬性對應。 */
export function DialogHeader({ titleId, descriptionId, title, children }: {
  titleId: string;
  descriptionId?: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h2 id={titleId} className="text-lg font-semibold text-surface-50">{title}</h2>
      {children ? <p id={descriptionId} className="text-sm leading-relaxed break-words text-surface-300">{children}</p> : null}
    </div>
  );
}

export function Spinner({ className = 'size-4' }: { className?: string }) {
  return <span className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current/25 border-t-current ${className}`} aria-hidden />;
}
