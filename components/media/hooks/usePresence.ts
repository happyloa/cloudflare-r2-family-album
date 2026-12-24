import { useEffect, useState } from 'react';

import { prefersReducedMotion } from '../motion';

type Presence<T> = {
  shown: T | null;
  closing: boolean;
  /** 每次重新開啟加一。離場動畫還沒播完又開啟時，拿來當 key 就能從乾淨的狀態開始。 */
  round: number;
};

/**
 * usePresence Hook: 關閉後把最後的內容多留一小段時間，讓離場動畫播完再卸載。
 * 減少動態效果時立即卸載。closing 期間的內容只供顯示，不能再操作。
 */
export function usePresence<T>(value: T | null, exitMs = 200): Presence<T> {
  const [state, setState] = useState<Presence<T>>({ shown: value, closing: false, round: 0 });
  let current = state;

  // 在渲染當下就換成新狀態，開啟的第一個畫面不會先閃過上一次的內容。
  if (value !== null) {
    if (state.shown !== value || state.closing) {
      const reopened = state.closing || state.shown === null;
      current = { shown: value, closing: false, round: state.round + (reopened ? 1 : 0) };
    }
  } else if (state.shown !== null && !state.closing) {
    current = prefersReducedMotion() ? { ...state, shown: null } : { ...state, closing: true };
  }
  if (current !== state) setState(current);

  useEffect(() => {
    if (!current.closing) return;
    const timer = window.setTimeout(() => setState((previous) => ({ ...previous, shown: null, closing: false })), exitMs);
    return () => window.clearTimeout(timer);
  }, [current.closing, exitMs]);

  return current;
}
