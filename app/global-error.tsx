'use client';

import { useEffect } from 'react';

type GlobalErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** 根 layout 發生錯誤時的獨立文件；global CSS 不會在此 fallback 中載入，所以色碼直接寫死，對應 globals.css 的 surface／primary 色票。 */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error('Global rendering failed', {
      digest: error.digest ?? 'client-render-error',
    });
  }, [error]);

  return (
    <html lang="zh-Hant">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          background: '#0e0d0c',
          color: '#ebe8e2',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <main
          role="alert"
          aria-labelledby="global-error-title"
          style={{
            boxSizing: 'border-box',
            display: 'grid',
            minHeight: '100vh',
            placeItems: 'center',
            padding: '24px',
          }}
        >
          <section
            style={{
              width: 'min(100%, 420px)',
              textAlign: 'center',
            }}
          >
            <h1 id="global-error-title" style={{ fontSize: '24px', fontWeight: 500, lineHeight: 1.5, margin: 0 }}>相簿暫時無法開啟</h1>
            <p style={{ color: '#bfbab1', lineHeight: 1.6, margin: '12px 0 24px' }}>
              請稍後再試，或重新整理頁面。
            </p>
            <button
              type="button"
              onClick={reset}
              style={{
                border: 0,
                borderRadius: '10px',
                background: '#ebe8e2',
                color: '#0e0d0c',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: 500,
                minHeight: '44px',
                padding: '10px 20px',
              }}
            >
              再試一次
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}
