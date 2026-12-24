import type { Metadata, Viewport } from 'next';
import { FontLoader } from '@/components/FontLoader';
import './globals.css';

// 設定 Metadata，包含 SEO 與爬蟲設定
export const metadata: Metadata = {
  title: '我們這一家',
  description: '我們的家庭相簿，收藏每一趟旅程的回憶。',
  robots: {
    // 請搜尋引擎不要索引；瀏覽仍為公開，robots 不是存取控制。
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      'max-image-preview': 'none',
      'max-snippet': 0,
      'max-video-preview': 0
    }
  }
};

// 讓內容延伸到瀏海與底部橫條的範圍，全螢幕預覽才會真的滿版；各元件自己留出安全距離。
export const viewport: Viewport = { viewportFit: 'cover', themeColor: '#0e0d0c' };

/**
 * RootLayout: 應用程式的根佈局
 * 包含全域樣式與相簿版面
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant" className="bg-surface-950">
      <body className="min-h-screen bg-surface-950 text-surface-100 antialiased">
        <FontLoader />
        {/* 主要內容區域；未預期錯誤由 app/error.tsx 與 app/global-error.tsx 處理。 */}
        <main>{children}</main>
      </body>
    </html>
  );
}
