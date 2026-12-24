import type { KeyboardEvent, MouseEvent } from 'react';

import type { MediaTarget } from '../types';
import { useLongPress } from './useLongPress';
import { type ClickModifiers, makeSelectionId, type SelectionId } from './useSelection';

export type CardInteractionProps = {
  isAdmin: boolean;
  selectionMode: boolean;
  onItemClick: (id: SelectionId, modifiers: ClickModifiers) => void;
  onToggleSelect: (id: SelectionId) => void;
  onContextMenu: (event: { clientX: number; clientY: number; preventDefault: () => void }, target: MediaTarget) => void;
};

/**
 * useCardInteractions Hook: 資料夾與媒體卡片共用的點選、鍵盤、長按與右鍵行為
 * 回傳的函式依項目產生兩組事件：card 掛在整張卡片，button 掛在開啟用的按鈕。
 */
export function useCardInteractions({
  isAdmin, selectionMode, onItemClick, onToggleSelect, onContextMenu
}: CardInteractionProps) {
  const longPress = useLongPress(onToggleSelect);

  return (target: MediaTarget, onOpen: (trigger: HTMLElement) => void) => {
    const id = makeSelectionId(target.key, target.isFolder);
    const hasModifier = (event: ClickModifiers) => isAdmin && (event.shiftKey || event.ctrlKey || event.metaKey);
    const selectWithModifiers = ({ shiftKey, ctrlKey, metaKey }: ClickModifiers) =>
      onItemClick(id, { shiftKey, ctrlKey, metaKey });

    return {
      card: {
        onContextMenu: (event: MouseEvent<HTMLElement>) => { if (isAdmin) onContextMenu(event, target); },
        onTouchStart: isAdmin ? () => longPress.start(id) : undefined,
        onTouchMove: longPress.cancel,
        onTouchEnd: longPress.cancel,
        onTouchCancel: longPress.cancel,
      },
      button: {
        onClick: (event: MouseEvent<HTMLElement>) => {
          if (longPress.consumeClick()) return;
          if (hasModifier(event)) selectWithModifiers(event);
          else if (isAdmin && selectionMode) onToggleSelect(id);
          else onOpen(event.currentTarget);
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
          if ((event.key !== 'Enter' && event.key !== ' ') || !hasModifier(event)) return;
          event.preventDefault();
          selectWithModifiers(event);
        },
      },
    };
  };
}
