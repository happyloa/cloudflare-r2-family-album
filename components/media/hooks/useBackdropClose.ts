import { useRef, type MouseEvent } from 'react';

/**
 * 遮罩點擊關閉：mousedown 若發生在對話框內（例如在輸入框拖曳選字），
 * 即使滑鼠放開在遮罩上，瀏覽器仍會把 click 派發到遮罩，這時不應關閉。
 */
export function useBackdropClose() {
  const pressedInsideRef = useRef(false);
  return {
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      pressedInsideRef.current = event.target !== event.currentTarget;
    },
    isBackdropClick: (event: MouseEvent<HTMLElement>) => {
      const pressedInside = pressedInsideRef.current;
      pressedInsideRef.current = false;
      return event.target === event.currentTarget && !pressedInside;
    },
  };
}
