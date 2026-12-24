import { flushSync } from 'react-dom';

export const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** 沒有 matchMedia 的環境（伺服器、測試）一律不播動畫。 */
export function prefersReducedMotion() {
  return typeof window === 'undefined'
    || typeof window.matchMedia !== 'function'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// 同時命名太多元素會拖慢快照；一個畫面最多也就這麼多張縮圖。
const MAX_NAMED_TILES = 60;

function visibleTiles() {
  return [...document.querySelectorAll<HTMLElement>('[data-tile]')].filter((tile) => {
    const box = tile.getBoundingClientRect();
    return box.bottom > 0 && box.top < window.innerHeight;
  }).slice(0, MAX_NAMED_TILES);
}

let activeTransition: ViewTransition | null = null;
let namedTiles = new Set<HTMLElement>();

function clearTileNames() {
  namedTiles.forEach((tile) => { tile.style.viewTransitionName = ''; });
  namedTiles = new Set();
  document.documentElement.removeAttribute('data-tile-transition');
}

/**
 * 篩選、排序與疏密切換時，讓畫面上的縮圖滑到新位置，而不是瞬間跳換。
 * 瀏覽器不支援 View Transitions 或使用者要求減少動態時，直接更新。
 * update 會晚一個影格執行，呼叫端要傳明確的新值；輸入框不能用，會打斷注音組字。
 */
export function withTileTransition(update: () => void) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function' || prefersReducedMotion()) {
    update();
    return;
  }

  activeTransition?.skipTransition();
  clearTileNames();
  const names = namedTiles;
  const nameVisibleTiles = () => {
    for (const tile of visibleTiles()) {
      if (names.has(tile)) continue;
      tile.style.viewTransitionName = `tile-${names.size}`;
      names.add(tile);
    }
  };

  nameVisibleTiles();
  document.documentElement.setAttribute('data-tile-transition', '');
  const transition = document.startViewTransition(() => {
    flushSync(update);
    // 連點時舊的轉場已被略過，但更新仍會執行；這時縮圖的名稱屬於新的轉場，不能再動。
    if (names === namedTiles) nameVisibleTiles();
  });
  activeTransition = transition;
  // 被略過的轉場 ready 會以錯誤結束；畫面仍會更新，不需處理。
  transition.ready.catch(() => {});
  void transition.finished.catch(() => {}).then(() => {
    if (activeTransition !== transition) return;
    activeTransition = null;
    clearTileNames();
  });
}

/** 把已載入的圖片縮成一小塊模糊底色，不必再下載一次。失敗時（例如圖片無法讀取）就不顯示。 */
export function sampleImage(image: HTMLImageElement, size = 28) {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return null;
  try {
    const canvas = document.createElement('canvas');
    const scale = size / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}
