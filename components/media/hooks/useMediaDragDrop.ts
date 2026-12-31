import { DragEvent, useState } from 'react';

import { MAX_FOLDER_DEPTH } from '@/lib/constants';
import { getDepth, getParentPath, sanitizePath } from '@/lib/path';
import { MediaTarget, MessageTone } from '../types';

type UseMediaDragDropProps = {
  isAdmin: boolean;
  pushMessage: (text: string, tone: MessageTone) => void;
  handleMove: (items: MediaTarget[], targetPrefix: string) => Promise<boolean>;
};

/**
 * useMediaDragDrop Hook: 處理媒體與資料夾的拖曳移動
 * 允許管理員把檔案或資料夾拖到其它資料夾，或拖到「回到上一層」區域；拖曳已選取的項目時，整批一起移動。
 * 資料夾移動會擋掉「移到自己/子孫」與超過層數的情況。
 */
export function useMediaDragDrop({
  isAdmin,
  pushMessage,
  handleMove
}: UseMediaDragDropProps) {
  const [draggingItems, setDraggingItems] = useState<MediaTarget[]>([]);

  // 開始拖曳
  const handleItemDragStart = (items: MediaTarget[], event: DragEvent<HTMLElement>) => {
    if (!isAdmin) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', items.map((item) => item.key).join('\n'));
    // 延遲更新狀態，避免因 React 重新渲染導致 DOM 變更而中斷原生拖曳
    setTimeout(() => setDraggingItems(items), 0);
  };

  // 結束拖曳
  const handleItemDragEnd = () => setDraggingItems([]);

  // 放置：把拖曳中的項目移動到目標路徑
  const moveDraggedItemsTo = async (targetPrefix: string) => {
    if (!draggingItems.length || !isAdmin) return;
    const items = draggingItems;
    // 放開就收起放置區；來源卡片移走後不會再有 dragend。
    setDraggingItems([]);
    const target = sanitizePath(targetPrefix);
    const folders = items.filter((item) => item.isFolder);

    // 資料夾不可移動到自己或其子孫
    if (folders.some(({ key }) => target === key || target.startsWith(`${key}/`))) {
      pushMessage('資料夾不能移動到自己或其子資料夾。', 'error');
      return;
    }

    if (getDepth(target) + (folders.length ? 1 : 0) > MAX_FOLDER_DEPTH) {
      pushMessage('資料夾層數最多兩層，無法移動到這裡。', 'error');
      return;
    }

    // 已在此位置（目標等於目前所在的父層）
    if (items.every((item) => getParentPath(item.key) === target)) {
      pushMessage('項目已經在這個資料夾。', 'info');
      return;
    }

    await handleMove(items, target);
  };

  return { draggingItems, handleItemDragStart, handleItemDragEnd, moveDraggedItemsTo };
}
