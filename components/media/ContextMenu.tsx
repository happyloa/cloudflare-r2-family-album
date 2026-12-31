'use client';

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useMenu } from './hooks/useMenu';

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

  useMenu(ref, open, onClose);

  // 選單固定在游標的位置，頁面捲動或改變大小後就對不上了，直接關閉。
  useEffect(() => {
    if (!open) return;
    const openingScroll = { x: window.scrollX, y: window.scrollY };
    const handleScroll = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      if (event.target === document && window.scrollX === openingScroll.x && window.scrollY === openingScroll.y) return;
      onClose();
    };

    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', onClose);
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
