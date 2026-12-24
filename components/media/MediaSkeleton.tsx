'use client';

import type { CSSProperties } from 'react';

const FULL_ROW = { '--span-2': 2, '--span-3': 3, '--span-4': 4, '--span-6': 6 } as CSSProperties;

/** 載入中的佔位，高度與實際版面一致，載入後不會跳動；裝飾用的方塊不讀給輔助工具聽，只說一次狀態。 */
export function MediaSkeleton({ isRootLevel = true }: { isRootLevel?: boolean }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">正在載入相簿內容</span>
      <div aria-hidden="true">
        <div className={`flex flex-wrap gap-2 ${isRootLevel ? 'mb-7' : 'mb-4'}`}>
          <div className="skeleton h-11 flex-[1_1_8.5rem] rounded-[10px] sm:max-w-72 pointer-fine:h-10" />
          <div className="skeleton h-11 w-51 rounded-[10px] pointer-fine:h-10" />
          {isRootLevel ? null : <div className="skeleton h-11 w-full rounded-[10px] sm:hidden" />}
        </div>
        {isRootLevel ? (
          <div className="album-grid">
            <div className="album-group" style={FULL_ROW}>
              <header className="border-t border-hairline pt-3">
                <div className="flex h-11 items-center"><div className="skeleton h-7 w-28 rounded" /></div>
              </header>
              {Array.from({ length: 12 }, (_, index) => (
                <div key={index} className={`album-card ${index >= 6 ? 'max-sm:hidden' : ''}`}>
                  <div className="album-stack"><div className="skeleton absolute inset-0 rounded" style={{ animationDelay: `${(index % 6) * 90}ms` }} /></div>
                  <div className="skeleton mt-3 h-4 w-3/4 rounded" />
                  <div className="skeleton mt-2 h-3 w-2/5 rounded" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="photo-grid">
            {Array.from({ length: 13 }, (_, index) => (
              <div key={index} className="skeleton tile" data-feature={index === 0 || undefined} style={{ animationDelay: `${(index % 5) * 90}ms` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
