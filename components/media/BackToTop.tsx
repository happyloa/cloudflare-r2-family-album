'use client';

import { type RefObject, useEffect, useState } from 'react';

import { ArrowUpIcon } from './icons';
import { prefersReducedMotion } from './motion';

/** 往下捲超過兩個畫面後出現。 */
export function BackToTop({ raised, headingRef }: { raised: boolean; headingRef: RefObject<HTMLElement | null> }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => setVisible(window.scrollY > window.innerHeight * 2);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  return (
    <button
      type="button"
      onClick={() => {
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        // 按鈕捲上去後會消失，焦點跟著回到標題，鍵盤才能從頭開始。
        headingRef.current?.focus({ preventScroll: true });
      }}
      aria-label="回到頂端"
      title="回到頂端"
      inert={!visible}
      className={`fixed right-4 z-30 flex size-11 items-center justify-center rounded-full border border-hairline bg-surface-800 text-surface-200 shadow-lg transition-[opacity,transform,color] duration-300 hover:text-surface-50 sm:right-6 ${visible ? 'opacity-100' : 'pointer-events-none translate-y-3 opacity-0'}`}
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${raised ? '5.25rem' : '1.25rem'})` }}
    >
      <ArrowUpIcon />
    </button>
  );
}
