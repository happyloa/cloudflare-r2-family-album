'use client';

/** 載入中的佔位，形狀與相簿卡片、照片牆一致；裝飾用的方塊不讀給輔助工具聽，只說一次狀態。 */
export function MediaSkeleton({ isRootLevel = true }: { isRootLevel?: boolean }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">正在載入相簿內容</span>
      <div aria-hidden="true">
        <div className="mb-8 flex gap-2">
          <div className="skeleton h-11 flex-1 rounded-[10px] sm:max-w-80 sm:flex-none sm:basis-80" />
          <div className="skeleton h-11 w-44 rounded-[10px] sm:ml-auto" />
        </div>
        {isRootLevel ? (
          <div className="album-grid">
            {Array.from({ length: 12 }, (_, index) => (
              <div key={index} className={`pt-2.5 ${index >= 6 ? 'max-sm:hidden' : ''}`}>
                <div className="album-stack"><div className="skeleton absolute inset-0 rounded-sm" style={{ animationDelay: `${(index % 6) * 90}ms` }} /></div>
                <div className="skeleton mt-3 h-4 w-3/4 rounded" />
                <div className="skeleton mt-2 h-3 w-2/5 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <div className="photo-grid">
            {Array.from({ length: 13 }, (_, index) => (
              <div key={index} className="skeleton aspect-square rounded-(--tile-radius) data-feature:col-span-2 data-feature:row-span-2" data-feature={index === 0 || undefined} style={{ animationDelay: `${(index % 5) * 90}ms` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
