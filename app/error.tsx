'use client';

import { useEffect } from 'react';

import { AlertIcon } from '@/components/media/icons';

type RouteErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** Next App Router 的頁面層錯誤邊界；不把原始錯誤文字顯示給訪客。 */
export default function RouteError({ error, reset }: RouteErrorProps) {
  useEffect(() => {
    console.error('Route rendering failed', {
      digest: error.digest ?? 'client-render-error',
    });
  }, [error]);

  return (
    <section
      role="alert"
      aria-labelledby="route-error-title"
      className="page flex min-h-dvh items-center justify-center py-10"
    >
      <div className="flex max-w-md flex-col items-center gap-6 text-center">
        <AlertIcon className="size-11 text-[#f1a7a2]" />
        <div className="space-y-1.5">
          <h1 id="route-error-title" className="text-2xl leading-9 font-medium text-surface-50">暫時無法顯示相簿</h1>
          <p className="text-sm leading-6 text-surface-300">
            請稍後再試；若問題持續發生，請重新整理頁面。
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="btn btn-primary"
          >
            再試一次
          </button>
          <a
            href="/"
            className="btn btn-quiet"
          >
            回到首頁
          </a>
        </div>
      </div>
    </section>
  );
}
