import { useCallback, useEffect, useRef } from 'react';

const LONG_PRESS_MS = 450;

/**
 * useLongPress Hook: 觸控長按偵測（用於手機進入多選模式）
 * - start(id)：touchstart 時呼叫，按住超過 LONG_PRESS_MS 即觸發 onLongPress
 * - cancel：touchmove / touchend / touchcancel 時呼叫，取消計時（捲動或短按不觸發）
 * - consumeClick()：長按觸發後回傳 true 一次，用來吞掉緊接而來的 click
 */
export function useLongPress(onLongPress: (id: string) => void) {
  const timer = useRef<number>(undefined);
  const firedRef = useRef(false);

  const cancel = useCallback(() => window.clearTimeout(timer.current), []);
  useEffect(() => cancel, [cancel]);

  const start = (id: string) => {
    cancel();
    firedRef.current = false;
    timer.current = window.setTimeout(() => {
      firedRef.current = true;
      // Safari 沒有震動 API。
      navigator.vibrate?.(10);
      onLongPress(id);
    }, LONG_PRESS_MS);
  };

  const consumeClick = () => {
    const fired = firedRef.current;
    firedRef.current = false;
    return fired;
  };

  return { start, cancel, consumeClick };
}
