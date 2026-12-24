import { MediaGrid } from '@/components/MediaGrid';

type HomeProps = {
  searchParams: Promise<{ folder?: string | string[] }>;
};

/** 專案首頁：讀取網址中的資料夾，其餘畫面都在 MediaGrid */
export default async function Home({ searchParams }: HomeProps) {
  const { folder } = await searchParams;
  const initialPrefix = typeof folder === 'string' ? folder : '';

  return (
    <section aria-label="家庭相簿首頁">
      <MediaGrid initialPrefix={initialPrefix} />
    </section>
  );
}
