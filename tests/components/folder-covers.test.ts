import { afterEach, expect, it, vi } from 'vitest';

import { loadFolderCover } from '@/components/media/folderCovers';

afterEach(() => { vi.unstubAllGlobals(); });

const image = (key: string, thumbnailUrl?: string) => ({ key, url: `/media/${key}`, type: 'image', ...(thumbnailUrl ? { thumbnailUrl } : {}) });
const serve = (files: ReturnType<typeof image>[]) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ prefix: '', folders: [], files, nextCursor: null })));

it('prefers photos the browser can show over HEIC files without a thumbnail', async () => {
  serve([image('1.heic'), image('2.HEIF'), image('3.heic'), image('4.jpg'), image('5.heic', '/thumbs/5.webp')]);
  expect((await loadFolderCover('混合')).images).toEqual(['/media/4.jpg', '/thumbs/5.webp', '/media/1.heic']);
});

it('still tries HEIC files when a folder has nothing else', async () => {
  serve([image('1.heic')]);
  expect((await loadFolderCover('只有 HEIC')).images).toEqual(['/media/1.heic']);
});
