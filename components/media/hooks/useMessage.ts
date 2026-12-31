import { useCallback, useEffect, useRef, useState } from 'react';

import { MessageTone } from '../types';

export type Message = { id: number; text: string; tone: MessageTone };

/**
 * useMessage Hook: 全域訊息提示管理
 * 提供顯示訊息 (info, success, error) 並自動消失的功能；錯誤需要較長的閱讀時間，停留 10 秒。
 * 傳入空字串會收起目前的訊息；內容相同的訊息也會重新計時。
 */
export function useMessage() {
  const [message, setMessage] = useState<Message | null>(null);
  const nextIdRef = useRef(0);

  const pushMessage = useCallback((text: string, tone: MessageTone = 'info') => {
    setMessage(text ? { id: ++nextIdRef.current, text, tone } : null);
  }, []);

  // 設定自動消失計時器
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.tone === 'error' ? 10000 : 5000);
    return () => clearTimeout(timer);
  }, [message]);

  return { message, pushMessage };
}
