'use client';

import type { Message } from './hooks/useMessage';
import { usePresence } from './hooks/usePresence';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { MessageTone } from './types';

const TONES = {
  info: { Icon: InfoIcon, color: 'text-surface-300' },
  success: { Icon: CheckIcon, color: 'text-primary-300' },
  error: { Icon: AlertIcon, color: 'text-[#f1a7a2]' }
} satisfies Record<MessageTone, unknown>;

/** 提示訊息，疊在所有對話框上面，但點擊會穿過去，不擋住底下的按鈕。 */
export function MessageToast({ message }: { message: Message | null }) {
  const { shown, closing } = usePresence(message, 180);
  if (!shown) return null;
  const { Icon, color } = TONES[shown.tone];

  return (
    <div className="toast-area">
      <div key={shown.id} className="toast" data-closing={closing || undefined} role="status" aria-live="assertive">
        <Icon className={`mt-px size-5 shrink-0 ${color}`} />
        <span className="min-w-0 break-words">{shown.text}</span>
      </div>
    </div>
  );
}
