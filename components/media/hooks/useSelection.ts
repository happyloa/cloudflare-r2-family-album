import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { MAX_BATCH_ITEMS } from '@/lib/constants';

/**
 * 選取項目的複合識別碼：用 d::/f:: 前綴區分資料夾與檔案，避免 key 字串碰撞。
 */
export type SelectionId = string;

export const makeSelectionId = (key: string, isFolder: boolean): SelectionId =>
  `${isFolder ? 'd' : 'f'}::${key}`;

const parseSelectionId = (id: SelectionId) => ({ key: id.slice(3), isFolder: id.startsWith('d') });

export type ClickModifiers = {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
};

/**
 * useSelection Hook: 仿 Google Drive 的多選邏輯
 * - 點選 checkbox 或 Ctrl/Cmd+點擊：切換單一項目
 * - Shift+點擊：以錨點為起點做範圍選取
 * orderedIds 需依畫面顯示順序（資料夾在前、檔案在後）傳入，供範圍選取使用。
 */
export function useSelection(orderedIds: SelectionId[]) {
  const [selected, setSelected] = useState<Set<SelectionId>>(new Set());
  const anchorRef = useRef<SelectionId | null>(null);

  // 清掉已不存在的項目（例如刪除、移動或切換資料夾後）
  useEffect(() => {
    setSelected((prev) => {
      const valid = new Set(orderedIds);
      const remaining = [...prev].filter((id) => valid.has(id));
      return remaining.length === prev.size ? prev : new Set(remaining);
    });
  }, [orderedIds]);

  const isSelected = useCallback((id: SelectionId) => selected.has(id), [selected]);

  const clear = useCallback(() => {
    setSelected(new Set());
    anchorRef.current = null;
  }, []);

  const toggle = useCallback((id: SelectionId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchorRef.current = id;
  }, []);

  // 移動與刪除一次最多處理這麼多項，選再多也送不出去。
  const selectAll = useCallback(() => {
    setSelected(new Set(orderedIds.slice(0, MAX_BATCH_ITEMS)));
  }, [orderedIds]);

  // 處理點擊事件（含修飾鍵）
  const handleClick = useCallback(
    (id: SelectionId, { ctrlKey, metaKey, shiftKey }: ClickModifiers) => {
      if (shiftKey && anchorRef.current) {
        const anchorIndex = orderedIds.indexOf(anchorRef.current);
        const targetIndex = orderedIds.indexOf(id);
        if (anchorIndex !== -1 && targetIndex !== -1) {
          const [start, end] = anchorIndex < targetIndex
            ? [anchorIndex, targetIndex]
            : [targetIndex, anchorIndex];
          setSelected((prev) => new Set([...prev, ...orderedIds.slice(start, end + 1)]));
          return;
        }
      }

      if (ctrlKey || metaKey) {
        toggle(id);
        return;
      }

      setSelected(new Set([id]));
      anchorRef.current = id;
    },
    [orderedIds, toggle]
  );

  const selectedItems = useMemo(
    () => [...selected].map(parseSelectionId),
    [selected]
  );

  return {
    selectedCount: selected.size,
    selectedItems,
    selectionMode: selected.size > 0,
    isSelected,
    toggle,
    selectAll,
    clear,
    handleClick
  };
}
