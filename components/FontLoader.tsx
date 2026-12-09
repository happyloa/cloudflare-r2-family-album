'use client';

import { useEffect } from 'react';

/**
 * Noto Sans TC 的 @font-face 有一百多段，字型檔又以最高優先權下載，放在關鍵路徑會拖慢第一次造訪。
 * 等頁面可互動後才載入；在那之前先用 globals.css 裡排在後面的系統字型。
 */
export function FontLoader() {
  useEffect(() => {
    void import('@fontsource-variable/noto-sans-tc');
  }, []);
  return null;
}
