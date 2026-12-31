import { type RefObject, useEffect } from 'react';

import { hasOpenDialog } from './useFocusTrap';

/**
 * useMenu Hook: 選單共用的焦點與鍵盤操作
 * 開啟時聚焦第一個可用項目，方向鍵、Home、End 在項目間移動；Esc、Tab 或點選單外面就關閉，並把焦點還給開啟前的元素。
 * 選單開著時可能跳出對話框（例如上傳的容量確認），這時鍵盤與點擊都交給對話框。
 */
export function useMenu(
  menuRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  /** 會自己切換開關的按鈕，按它不算點在外面。 */
  triggerRef?: RefObject<HTMLElement | null>
) {
  useEffect(() => {
    if (!open) return;

    const getItems = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => getItems()[0]?.focus({ preventScroll: true }), 0);

    const handlePointerDown = (event: PointerEvent) => {
      if (hasOpenDialog()) return;
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef?.current?.contains(target)) onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (hasOpenDialog()) return;
      if (event.key === 'Tab') {
        onClose();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      const items = getItems();
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = {
        ArrowDown: (current + 1) % items.length,
        ArrowUp: (Math.max(current, 0) - 1 + items.length) % items.length,
        Home: 0,
        End: items.length - 1
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      items[next]?.focus();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus({ preventScroll: true });
    };
  }, [open, onClose, menuRef, triggerRef]);
}
