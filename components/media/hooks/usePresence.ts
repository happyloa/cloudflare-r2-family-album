import { useEffect, useState } from 'react';

import { prefersReducedMotion } from '../motion';

type Presence<T> = { shown: T | null; closing: boolean };

/**
 * usePresence Hook: 關閉後把最後的內容多留一小段時間，讓離場動畫播完再卸載。
 * 減少動態效果時立即卸載。closing 期間的內容只供顯示，不能再操作。
 */
export function usePresence<T>(value: T | null, exitMs = 200): Presence<T> {
  const [state, setState] = useState<Presence<T>>({ shown: value, closing: false });
  let current = state;

  // 在渲染當下就換成新狀態，開啟的第一個畫面不會先閃過上一次的內容。
  if (value !== null) {
    if (state.shown !== value || state.closing) current = { shown: value, closing: false };
  } else if (state.shown !== null && !state.closing) {
    current = prefersReducedMotion() ? { shown: null, closing: false } : { shown: state.shown, closing: true };
  }
  if (current !== state) setState(current);

  useEffect(() => {
    if (!current.closing) return;
    const timer = window.setTimeout(() => setState({ shown: null, closing: false }), exitMs);
    return () => window.clearTimeout(timer);
  }, [current.closing, exitMs]);

  return current;
}
