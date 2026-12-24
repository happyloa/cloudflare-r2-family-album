'use client';

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ContextMenuItem =
  | {
      type?: 'item';
      label: string;
      icon?: ReactNode;
      danger?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator' };

export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose
}: {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y, originX: 0, originY: 0 });

  // 開啟時先以游標位置定位，再根據實際尺寸夾擠回視窗內
  useLayoutEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const margin = 8;
    const nextX = Math.max(margin, Math.min(x, document.documentElement.clientWidth - w - margin));
    const nextY = Math.max(margin, Math.min(y, window.innerHeight - h - margin));
    // 從點下去的位置展開，選單被推回畫面內時也看得出是哪裡叫出來的。
    setPos({ x: nextX, y: nextY, originX: x - nextX, originY: y - nextY });
  }, [open, x, y]);

  // 開啟時把 focus 移入選單、補上方向鍵在項目間移動；關閉時把焦點還給觸發前的元素，
  // 讓鍵盤使用者不必再 Tab 過整個頁面才能到達剛開出來的選單。
  useEffect(() => {
    if (!open) return;

    const getMenuItems = () =>
      Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      getMenuItems()[0]?.focus({ preventScroll: true });
    }, 0);

    const handlePointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

      const items = getMenuItems();
      if (items.length === 0) return;
      event.preventDefault();
      const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = currentIndex === -1 ? 0 : (currentIndex + delta + items.length) % items.length;
      items[nextIndex]?.focus();
    };
    const openingScroll = { x: window.scrollX, y: window.scrollY };
    const handleScroll = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      if (event.target === document && window.scrollX === openingScroll.x && window.scrollY === openingScroll.y) return;
      onClose();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', onClose);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className="menu fixed z-[60] min-w-52"
      style={{ left: pos.x, top: pos.y, transformOrigin: `${pos.originX}px ${pos.originY}px` }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={`sep-${index}`} className="my-1.5 h-px bg-hairline" />;
        }
        return (
          <button
            key={item.label}
            role="menuitem"
            type="button"
            className="menu-item"
            data-danger={item.danger || undefined}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
