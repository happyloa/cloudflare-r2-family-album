import { MediaGrid } from '@/components/MediaGrid';

type HomeProps = {
  searchParams: Promise<{ folder?: string | string[] }>;
};

/**
 * Home Page: 專案首頁
 * 包含標題區塊與主要的媒體網格 (MediaGrid)
 */
export default async function Home({ searchParams }: HomeProps) {
  const { folder } = await searchParams;
  const initialPrefix = typeof folder === 'string' ? folder : '';

  return (
    <section className="space-y-8" aria-label="家庭相簿首頁">
      {/* 媒體列表區塊：載入中的骨架由 MediaGrid 自己顯示 */}
      <MediaGrid initialPrefix={initialPrefix} />
    </section>
  );
}
