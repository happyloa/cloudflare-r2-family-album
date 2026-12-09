import { useCallback, useState } from 'react';

export type ContextTarget = { key: string; isFolder: boolean };

type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
  target: ContextTarget | null;
};

const CLOSED: ContextMenuState = { open: false, x: 0, y: 0, target: null };

/**
 * useContextMenu Hook: 管理右鍵選單的開啟位置與目標項目
 */
export function useContextMenu() {
  const [state, setState] = useState<ContextMenuState>(CLOSED);

  const openMenu = useCallback(
    (event: { clientX: number; clientY: number; preventDefault: () => void; currentTarget?: unknown }, target: ContextTarget) => {
      event.preventDefault();
      let { clientX: x, clientY: y } = event;
      // 鍵盤啟動按鈕時 click 的座標是 (0, 0)，改用按鈕左下角當錨點。
      if (x === 0 && y === 0 && event.currentTarget instanceof HTMLElement) {
        const rect = event.currentTarget.getBoundingClientRect();
        x = rect.left;
        y = rect.bottom;
      }
      setState({ open: true, x, y, target });
    },
    []
  );

  const closeMenu = useCallback(() => setState(CLOSED), []);

  return { menu: state, openMenu, closeMenu };
}
