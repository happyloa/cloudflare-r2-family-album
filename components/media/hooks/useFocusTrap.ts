import { useEffect, useRef, type RefObject } from 'react';

type DialogOptions = {
  onEscape?: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  /** 關閉後焦點要回到哪裡；預覽會換張，所以在關閉當下才決定。 */
  returnFocus?: () => HTMLElement | null;
};

// 多個對話框重疊時，只有最上層處理鍵盤，全部關閉後才解鎖頁面捲動。
const dialogStack: symbol[] = [];

export const hasOpenDialog = () => dialogStack.length > 0;

const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, video[controls], [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container: HTMLElement | null) {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute('disabled') && !element.closest('[inert], [aria-hidden="true"]') &&
      (element.checkVisibility?.() ?? true)
  );
}

/** 共用對話框的焦點、Escape 與頁面捲動處理。 */
export function useFocusTrap<T extends HTMLElement = HTMLElement>(active: boolean, options: DialogOptions = {}) {
  const containerRef = useRef<T>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!active) return;

    const id = Symbol();
    dialogStack.push(id);
    document.body.classList.add('modal-open');
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      if (dialogStack.at(-1) !== id) return;
      const initial = optionsRef.current.initialFocus?.current ?? getFocusableElements(containerRef.current)[0];
      initial?.focus({ preventScroll: true });
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (dialogStack.at(-1) !== id) return;
      if (event.key === 'Escape' && optionsRef.current.onEscape) {
        event.preventDefault();
        optionsRef.current.onEscape();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = getFocusableElements(containerRef.current);
      const [edge, target] = event.shiftKey
        ? [focusable[0], focusable.at(-1)]
        : [focusable.at(-1), focusable[0]];
      const focused = document.activeElement;
      // 焦點還在中間時交給瀏覽器；到了盡頭、跑到對話框外，或沒有能聚焦的元素時才接手。
      if (target && focused !== edge && containerRef.current?.contains(focused)) return;
      event.preventDefault();
      target?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      const wasTop = dialogStack.at(-1) === id;
      dialogStack.splice(dialogStack.indexOf(id), 1);
      if (dialogStack.length === 0) document.body.classList.remove('modal-open');
      if (!wasTop) return;
      const target = optionsRef.current.returnFocus?.() ?? previouslyFocused;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [active]);

  return containerRef;
}
