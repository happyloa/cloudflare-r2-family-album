'use client';

import type { CardInteractionProps } from './hooks/useCardInteractions';
import { makeSelectionId } from './hooks/useSelection';
import { CheckIcon, MoreIcon } from './icons';
import type { MediaTarget } from './types';

/** 資料夾與媒體卡片角落的選取與更多按鈕。觸控不往上傳，按住按鈕才不會觸發卡片的長按選取。 */
export function CardControls({ target, name, selected, className = '', onToggleSelect, onContextMenu }: Pick<CardInteractionProps, 'onToggleSelect' | 'onContextMenu'> & {
  target: MediaTarget;
  name: string;
  selected: boolean;
  className?: string;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => onToggleSelect(makeSelectionId(target.key, target.isFolder))}
        onTouchStart={(event) => event.stopPropagation()}
        className={`tile-control tile-check ${className}`}
        aria-label={`${selected ? '取消選取' : '選取'} ${name}`}
        aria-pressed={selected}
      >
        <CheckIcon key={String(selected)} className="size-4" />
      </button>
      <button
        type="button"
        onClick={(event) => onContextMenu(event, target)}
        onTouchStart={(event) => event.stopPropagation()}
        className={`tile-control tile-more ${className}`}
        aria-label={`更多操作 ${name}`}
      >
        <MoreIcon />
      </button>
    </>
  );
}
