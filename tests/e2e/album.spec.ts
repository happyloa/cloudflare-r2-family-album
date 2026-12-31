import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const password = 'album-isolated-test-password';
const photo = (key: string, size = 100) => ({ key, size, url: `/test-media/${encodeURIComponent(key)}`, type: key.endsWith('.mp4') ? 'video' : 'image', lastModified: '2026-10-01T00:00:00Z' });

async function fixture(page: Page, paginated = false, names = ['photo.jpg', 'unsupported.heic', 'video.mp4']) {
  const folders = new Set(['2025旅行', '2025旅行/目的地', '2024回憶']);
  const files = new Map(names.map(key => [key, photo(key)]));
  if (paginated) for (let index = 0; index < 52; index++) files.set(`extra-${index}.jpg`, { ...photo(`extra-${index}.jpg`), lastModified: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString() });
  const mutations: string[] = [];
  const trash = new Map<string, ReturnType<typeof photo> & { originalKey: string; trashedAt: string; expiresAt: string }>();
  let failMove = false;
  await page.route('**/test-media/**', async route => {
    if (/heic/.test(route.request().url())) return route.fulfill({ status: 404 });
    if (/mp4/.test(route.request().url())) return route.fulfill({ contentType: 'video/webm', body: readFileSync('tests/fixtures/clip.webm') });
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#567a96"/><stop offset="1" stop-color="#edd4bb"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h800v600H0z"/><path fill="#38574d" d="M0 600V410l230-260 240 340 170-250 160 180v180z"/></svg>' });
  });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.pathname === '/api/media' && method === 'GET') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const parent = (key: string) => key.split('/').slice(0, -1).join('/');
      const entries = [
        ...[...folders].filter(key => parent(key) === prefix).map(key => ({ folder: { key, name: key.split('/').at(-1) } })),
        ...[...files.values()].filter(item => parent(item.key) === prefix).map(file => ({ file })),
      ];
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      // The paginated fixture returns short pages, as R2 may, so a listing always needs several requests.
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 48), paginated ? 20 : 200);
      const slice = entries.slice(offset, offset + limit);
      return json({ prefix, folders: slice.flatMap(item => 'folder' in item ? [item.folder] : []), files: slice.flatMap(item => 'file' in item ? [item.file] : []), nextCursor: offset + limit < entries.length ? String(offset + limit) : null });
    }
    // The real authentication and upload-policy endpoints run against a test-only password.
    if (url.pathname === '/api/upload' && method === 'GET') return route.continue();
    const body = request.headers()['content-type']?.includes('application/json') ? request.postDataJSON() : {};
    if (body.action === 'validate' || body.action === 'logout') return route.continue();
    if (!request.headers()['x-admin-token']?.startsWith('session.')) return json({ error: '未授權' }, 401);
    if (url.pathname === '/api/media/usage') return json({ totalBytes: [...files.values()].reduce((sum, item) => sum + item.size, 0) });
    if (url.pathname === '/api/trash') {
      if (method === 'GET') {
        const offset = Number(url.searchParams.get('cursor') ?? 0);
        const entries = [...trash.values()];
        return json({ files: entries.slice(offset, offset + 4), nextCursor: offset + 4 < entries.length ? String(offset + 4) : null, retentionDays: 15 });
      }
      const completedKeys: string[] = [];
      const failures: { key: string; error: string }[] = [];
      if (body.keys.length > 10) return json({ error: '每次最多 10 項' }, 400);
      for (const key of body.keys) {
        const item = trash.get(key);
        if (body.action === 'restore' && item && files.has(item.originalKey)) { failures.push({ key, error: '原位置已有同名項目' }); continue; }
        if (body.action === 'restore' && item) files.set(item.originalKey, photo(item.originalKey));
        trash.delete(key); completedKeys.push(key);
      }
      mutations.push(`trash-${body.action}`);
      return json({ completedKeys, failures });
    }
    if (url.pathname === '/api/upload') {
      mutations.push('upload'); files.set('uploaded.png', photo('uploaded.png'));
      return json({ media: [files.get('uploaded.png')], failures: [] });
    }
    mutations.push(body.action);
    if (body.action === 'create-folder') {
      const key = [body.prefix, body.name].filter(Boolean).join('/'); folders.add(key);
      return json({ folder: { key, name: body.name } });
    }
    if (body.action === 'rename') {
      if (body.isFolder) { folders.delete(body.key); folders.add(body.newName); return json({ folder: { key: body.newName, name: body.newName } }); }
      const extension = body.key.slice(body.key.lastIndexOf('.'));
      const key = body.newName.endsWith(extension) ? body.newName : body.newName + extension;
      files.delete(body.key); files.set(key, photo(key)); return json({ media: files.get(key) });
    }
    if (body.action === 'move' || body.action === 'batch-move') {
      if (failMove) { failMove = false; return json({ error: '目的地已有同名資料夾，請重試。' }, 409); }
      for (const item of body.items ?? [body]) {
        const key = [body.targetPrefix, item.key.split('/').at(-1)].filter(Boolean).join('/');
        if (item.isFolder) { folders.delete(item.key); folders.add(key); }
        else { files.delete(item.key); files.set(key, photo(key)); }
      }
      return json({ ok: true });
    }
    if (body.action === 'batch-delete') {
      for (const item of body.items) {
        if (item.isFolder) folders.delete(item.key);
        else {
          const media = files.get(item.key);
          if (media) {
            const now = Date.now();
            const key = `.family-album-trash/${now + 15 * 86400000}/${now}-01234567-1234-4234-8234-012345678901/${item.key}`;
            trash.set(key, { ...media, key, originalKey: item.key, trashedAt: new Date(now).toISOString(), expiresAt: new Date(now + 15 * 86400000).toISOString() });
          }
          files.delete(item.key);
        }
      }
      return json({ ok: true });
    }
    throw new Error(`Unmocked test API operation: ${method} ${url.pathname}`);
  });
  return { mutations, files, folders, trash, failNextMove: () => { failMove = true; } };
}

async function login(page: Page) {
  await page.getByRole('button', { name: '啟用管理模式' }).click();
  await page.getByLabel('管理密碼', { exact: true }).fill(password);
  await page.getByRole('button', { name: '確認' }).click();
  await expect(page.getByRole('button', { name: '退出管理' })).toBeVisible();
}

async function more(page: Page, name: string) {
  const article = page.locator('article').filter({ has: page.getByRole('button', { name: `預覽媒體 ${name}`, exact: true }) });
  const touch = await page.evaluate(() => matchMedia('(hover:none)').matches);
  if (touch) await article.getByRole('button', { name: `更多操作 ${name}`, exact: true }).tap();
  else { await article.hover(); await article.getByRole('button', { name: `更多操作 ${name}`, exact: true }).click(); }
  await expect(page.getByRole('menu')).toBeVisible();
}

test('management waits for JavaScript before accepting the first click', async ({ page }) => {
  await fixture(page);
  let releaseScripts!: () => void;
  const scriptsReady = new Promise<void>(resolve => { releaseScripts = resolve; });
  await page.route(/\.js(?:\?|$)/, async route => {
    await scriptsReady;
    await route.continue();
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.getByRole('button', { name: '啟用管理模式' })).toBeDisabled();
  } finally {
    releaseScripts();
  }
  await login(page);
});

test('server protects management APIs and exposes the isolated upload policy', async ({ request }) => {
  const authorize = () => request.get('/api/upload', { headers: { 'x-admin-token': password } });
  const policy = await authorize();
  expect(policy.status()).toBe(200);
  expect(policy.headers()['cache-control']).toBe('no-store');
  expect(await policy.json()).toEqual({ limits: { maxFileCount: 20, maxTotalSizeMB: 32, maxImageSizeMB: 10, maxVideoSizeMB: 32 } });

  for (const [method, path] of [
    ['GET', '/api/upload'], ['GET', '/api/media/usage'], ['GET', '/api/trash'], ['POST', '/api/trash'],
    ['POST', '/api/media'], ['PATCH', '/api/media'], ['DELETE', '/api/media'],
    ['POST', '/api/upload'],
  ]) {
    // Reset the shared test IP's failure counter between unauthorized requests.
    expect((await authorize()).status()).toBe(200);
    expect((await request.fetch(path, { method, data: { action: 'validate' } })).status()).toBe(401);
  }
  expect((await authorize()).status()).toBe(200);
  expect((await request.get('/api/media?limit=0')).status()).toBe(400);
  expect((await request.post('/api/trash', { headers: { 'x-admin-token': password }, data: { action: 'delete', keys: ['photo.jpg'] } })).status()).toBe(400);
  expect((await request.get(`/api/trash?cursor=${'x'.repeat(2049)}`, { headers: { 'x-admin-token': password } })).status()).toBe(400);
});

test('public browsing, folder history, preview, keyboard navigation and responsive layout', async ({ page }, testInfo) => {
  await fixture(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '預覽媒體 photo.jpg' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^更多操作 / })).toHaveCount(0);
  await page.getByRole('button', { name: '開啟資料夾 2025旅行', exact: true }).click();
  await expect(page).toHaveURL(/folder=/);
  await expect(page.getByRole('button', { name: '開啟資料夾 目的地' })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: '預覽媒體 photo.jpg' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('"Noto Sans TC Variable"');
  // 字型樣式等頁面可互動後才載入，這時可能還沒套用，load() 找不到字型會回傳空陣列。
  await expect.poll(() => page.evaluate(async () => {
    const faces = await Promise.all([400, 500, 600, 700].map(weight =>
      document.fonts.load(`${weight} 16px "Noto Sans TC Variable"`, '我們這一家龍龜𠮷')));
    return faces.every(group => group.length > 0 && group.every(face => face.status === 'loaded'));
  })).toBe(true);
  const fontRequests = await page.evaluate(() => performance.getEntriesByType('resource').filter(item => /\.woff2?/.test(item.name)));
  expect(fontRequests.length).toBeGreaterThan(0);
  expect(fontRequests.every(item => new URL(item.name).origin === new URL(page.url()).origin)).toBe(true);
  await page.screenshot({ path: `.cache/${testInfo.project.name}-album.png`, fullPage: true });
});

test('back closes the preview first, and folders open at the top', async ({ page }) => {
  const state = await fixture(page);
  for (let index = 0; index < 30; index++) {
    for (const prefix of ['', '2025旅行/']) state.files.set(`${prefix}p${index}.jpg`, photo(`${prefix}p${index}.jpg`));
  }
  await page.goto('/');
  const folder = page.getByRole('button', { name: '開啟資料夾 2025旅行', exact: true });
  await expect(folder).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 400));
  await folder.evaluate((element: HTMLElement) => element.click());
  await expect(page.getByRole('button', { name: '開啟資料夾 目的地' })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const dialog = page.getByRole('dialog');
  const item = page.getByRole('button', { name: '預覽媒體 p5.jpg', exact: true });
  await item.click(); await expect(dialog).toBeVisible();
  await page.keyboard.press('ArrowRight');
  const scrolled = await page.evaluate(() => window.scrollY);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/folder=/);
  await expect(item).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

  // Closing on screen removes the extra history entry, so one more back leaves the folder.
  await item.click(); await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect(item).toBeFocused();
  await page.goBack();
  await expect(page).not.toHaveURL(/folder=/);
  await expect(folder).toBeVisible();
});

test('one back leaves the folder after a reload or forward lands on a closed preview', async ({ page }) => {
  const state = await fixture(page);
  for (let index = 0; index < 30; index++) state.files.set(`2025旅行/p${index}.jpg`, photo(`2025旅行/p${index}.jpg`));
  await page.goto('/');
  const folder = page.getByRole('button', { name: '開啟資料夾 2025旅行', exact: true });
  const item = page.getByRole('button', { name: '預覽媒體 p5.jpg', exact: true });
  const dialog = page.getByRole('dialog');
  const isPreviewEntry = () => page.evaluate(() => Boolean(window.history.state?.albumPreview));

  await folder.click();
  await item.click(); await expect(dialog).toBeVisible();
  expect(await isPreviewEntry()).toBe(true);
  await page.reload();
  await expect(item).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect.poll(isPreviewEntry).toBe(false);
  await page.goBack();
  await expect(page).not.toHaveURL(/folder=/);
  await expect(folder).toBeVisible();

  await folder.click();
  await item.click(); await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect.poll(isPreviewEntry).toBe(false);
  await page.evaluate(() => {
    const visits: boolean[] = [];
    window.addEventListener('popstate', event => visits.push(Boolean(event.state?.albumPreview)));
    Object.assign(window, { visits });
    window.history.forward();
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { visits: boolean[] }).visits)).toEqual([true, false]);
  await expect(item).toBeVisible();
  // The preview still opens and closes normally afterwards.
  await item.click(); await expect(dialog).toBeVisible();
  await page.goBack(); await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/folder=/);
  await page.goBack();
  await expect(page).not.toHaveURL(/folder=/);
  await expect(folder).toBeVisible();
});

test('video thumbnails request media only when approaching the viewport', async ({ page }) => {
  const state = await fixture(page);
  state.files.clear();
  for (let index = 0; index < 24; index++) state.files.set(`photo-${index}.jpg`, photo(`photo-${index}.jpg`));
  state.files.set('video.mp4', photo('video.mp4'));
  const videoRequests: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/test-media/video.mp4')) videoRequests.push(request.url());
  });
  await page.goto('/');
  const video = page.locator('article video[aria-label="video.mp4"]');
  await expect(video).toHaveCount(1);
  await expect(video).not.toHaveAttribute('src');
  expect(videoRequests).toHaveLength(0);
  await video.scrollIntoViewIfNeeded();
  await expect(video).toHaveAttribute('src', '/test-media/video.mp4');
  await expect.poll(() => videoRequests.length).toBeGreaterThan(0);
});

test('keyboard focus and dialogs work with forced colors and reduced motion', async ({ page }, testInfo) => {
  await fixture(page);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.goto('/');
  const manage = page.getByRole('button', { name: '啟用管理模式' });
  await expect(manage).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(manage).toBeFocused();
  expect(await manage.evaluate(element => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
  })).toBe(true);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('管理密碼', { exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `.cache/${testInfo.project.name}-forced-colors.png` });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(manage).toBeFocused();
  await login(page);
  const add = page.getByRole('button', { name: '新增', exact: true });
  await add.click();
  await page.getByRole('menuitem', { name: '建立資料夾', exact: true }).click();
  await expect(page.getByLabel('資料夾名稱', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await more(page, 'photo.jpg');
  await page.getByRole('menuitem', { name: '重新命名', exact: true }).click();
  await expect(page.getByLabel('新名稱', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  const photoCard = page.locator('article').filter({ has: page.getByRole('button', { name: '預覽媒體 photo.jpg', exact: true }) });
  await expect(photoCard.getByRole('button', { name: '更多操作 photo.jpg', exact: true })).toBeFocused();
});

test('sort, filter, video playback and unsupported preview fallback', async ({ page }) => {
  await fixture(page); await page.goto('/');
  await page.getByRole('button', { name: '名稱', exact: true }).click();
  await expect(page.getByRole('button', { name: '名稱', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '改為遞增' }).click();
  await expect(page.locator('article button[aria-label^="預覽媒體"]').first()).toHaveAttribute('aria-label', '預覽媒體 photo.jpg');
  await page.getByRole('button', { name: '影片', exact: true }).click();
  await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(1);
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await page.getByRole('button', { name: '預覽媒體 video.mp4' }).click();
  const video = page.getByRole('dialog').locator('video');
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(element => (element as HTMLVideoElement).play());
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  await video.focus(); await page.keyboard.press('ArrowLeft');
  await expect(video).toBeVisible();
  await page.getByRole('button', { name: '關閉', exact: true }).click();
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await page.getByRole('button', { name: '預覽媒體 unsupported.heic' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('無法載入預覽');
  await expect(page.getByRole('link', { name: '在新分頁開啟' })).toHaveAttribute('target', '_blank');
  await page.getByRole('button', { name: '重新載入', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
});

test('selection, batch move and maximum-depth controls', async ({ page }) => {
  const state = await fixture(page); await page.goto('/'); await login(page);
  for (const name of ['photo.jpg', 'unsupported.heic']) {
    const article = page.locator('article').filter({ has: page.getByText(name, { exact: true }) });
    if (await page.evaluate(() => matchMedia('(hover:none)').matches)) await article.getByRole('button', { name: `選取 ${name}`, exact: true }).tap();
    else { await article.hover(); await article.getByRole('button', { name: `選取 ${name}`, exact: true }).click(); }
  }
  // 用 Esc 取消移動只關掉視窗，選好的項目要留著。
  await page.getByRole('button', { name: '移動', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('已選取 2 項')).toBeVisible();
  await page.getByRole('button', { name: '移動', exact: true }).click();
  await page.getByRole('button', { name: '2025旅行，進入資料夾' }).click();
  await page.getByRole('button', { name: '目的地，進入資料夾' }).click();
  await page.getByRole('button', { name: '移動到這裡' }).click();
  expect(state.files.has('2025旅行/目的地/photo.jpg')).toBe(true);
  expect(state.files.has('2025旅行/目的地/unsupported.heic')).toBe(true);
  await page.getByRole('button', { name: '開啟資料夾 2025旅行', exact: true }).click();
  await page.getByRole('button', { name: '開啟資料夾 目的地', exact: true }).click();
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '已達資料夾層數上限' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: '上傳檔案' })).toBeEnabled();
});

test('empty state and recovery from a listing error', async ({ page }) => {
  const state = await fixture(page); state.files.clear(); state.folders.clear();
  let failListing = true;
  await page.route('**/api/media?*', route => failListing ? route.fulfill({ status: 500, json: { error: '隔離測試錯誤' } }) : route.fallback());
  await page.goto('/');
  await expect(page.getByText('無法載入目前資料夾', { exact: true })).toBeVisible();
  failListing = false;
  await page.getByRole('button', { name: '再試一次', exact: true }).click();
  await expect(page.getByText('目前沒有媒體或資料夾', { exact: true })).toBeVisible();
});

test('an interrupted listing keeps its photos and finishes from the load-more button', async ({ page }) => {
  const state = await fixture(page);
  for (let index = 0; index < 1100; index++) state.files.set(`大量${index}.jpg`, photo(`大量${index}.jpg`));
  let failed = 0;
  await page.route('**/api/media?*', route => {
    if (failed < 1 && new URL(route.request().url()).searchParams.has('cursor')) {
      failed++;
      return route.fulfill({ status: 500, json: { error: '隔離分頁錯誤' } });
    }
    return route.fallback();
  });
  await page.goto('/');
  const button = page.getByRole('button', { name: '載入更多', exact: true });
  await expect(button).toHaveCount(1);
  await expect(page.getByText('請按「載入更多」')).toBeVisible();
  await button.click();
  await expect(button).toHaveCount(0);
  await expect(page.getByText(`已顯示全部 ${state.files.size} 個媒體`)).toHaveCount(1);
});

test('destination pagination retries without discarding loaded folders', async ({ page }) => {
  const state = await fixture(page); await page.goto('/'); await login(page);
  for (let index = 0; index < 110; index++) state.folders.add(`目標${index}`);
  let failed = false;
  await page.route('**/api/media?*', route => {
    const url = new URL(route.request().url());
    if (!failed && url.searchParams.get('limit') === '100' && url.searchParams.has('cursor')) {
      failed = true;
      return route.fulfill({ status: 500, json: { error: '隔離分頁錯誤' } });
    }
    return route.fallback();
  });
  await more(page, 'photo.jpg'); await page.getByRole('menuitem', { name: /移動$/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '2025旅行，進入資料夾', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '再試一次', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '目標109，進入資料夾', exact: true })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
});

test('long filenames and dialogs fit narrow and landscape viewports', async ({ page }, testInfo) => {
  const state = await fixture(page);
  const name = '長檔名'.repeat(60) + '.jpg'; state.files.set(name, photo(name));
  await page.goto('/');
  for (const viewport of [{ width: 320, height: 640 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: `預覽媒體 ${name}`, exact: true }).click();
    const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await dialog.evaluate(element => element.scrollWidth <= window.innerWidth)).toBe(true);
    const title = dialog.locator('[id]').filter({ hasText: name }).first();
    expect((await title.boundingBox())?.height).toBeLessThanOrEqual(44);
    const counter = dialog.getByText(/^\d+ \/ \d+$/);
    expect((await counter.boundingBox())?.height).toBeLessThan(30);
    const previous = await dialog.getByRole('button', { name: '上一個', exact: true }).boundingBox();
    expect(previous).not.toBeNull();
    expect(previous!.y + previous!.height).toBeLessThanOrEqual(viewport.height);
    await page.screenshot({ path: `.cache/${testInfo.project.name}-dialog-${viewport.width}.png` });
    await page.getByRole('button', { name: '關閉', exact: true }).click();
  }
});

test('loads Noto Sans TC once the page is interactive', async ({ page }) => {
  await fixture(page); await page.goto('/');
  await expect.poll(() => page.evaluate(() => [...document.fonts].some(face => face.family.includes('Noto Sans TC')))).toBe(true);
});

test('desktop drag moves media to a folder', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', '手機以觸控多選與移動視窗操作。');
  // dragTo 會在按下滑鼠後才捲動找目標，起點就不在來源上；視窗要高到兩者同時看得到。
  await page.setViewportSize({ width: 1280, height: 1100 });
  const state = await fixture(page); await page.goto('/'); await login(page);
  const source = page.locator('article').filter({ has: page.getByRole('button', { name: '預覽媒體 photo.jpg', exact: true }) });
  const target = page.locator('article').filter({ has: page.getByRole('button', { name: '開啟資料夾 2024回憶', exact: true }) });
  await source.dragTo(target);
  await expect.poll(() => state.files.has('2024回憶/photo.jpg')).toBe(true);
  // 來源卡片被移除後收不到 dragend，之後從桌面拖入的檔案仍要被頁面接住。
  const accepted = await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
    const event = new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(accepted).toBe(true);
});

test('dragging one selected item moves the whole selection', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', '手機以觸控多選與移動視窗操作。');
  await page.setViewportSize({ width: 1280, height: 1100 });
  const state = await fixture(page); state.files.set('second.jpg', photo('second.jpg'));
  await page.goto('/'); await login(page);
  const card = (name: string) => page.locator('article').filter({ has: page.locator(`[data-media-key="${name}"]`) });
  for (const name of ['photo.jpg', 'second.jpg']) await card(name).locator('[data-media-key]').click({ modifiers: ['ControlOrMeta'] });
  await card('photo.jpg').dragTo(page.locator('article').filter({ hasText: '2024回憶' }));
  await expect.poll(() => state.files.has('2024回憶/photo.jpg') && state.files.has('2024回憶/second.jpg')).toBe(true);
});

test('the strip shown while dragging accepts drops when folders are out of view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', '手機以觸控多選與移動視窗操作。');
  const state = await fixture(page); await page.goto('/'); await login(page);
  const strip = page.locator('[data-drop-strip]');
  await expect(strip).toHaveCount(0);
  await page.getByRole('button', { name: '預覽媒體 photo.jpg', exact: true }).hover();
  await page.mouse.down();
  await page.mouse.move(640, 400, { steps: 4 });
  await strip.getByText('2024回憶').locator('..').hover();
  await page.mouse.up();
  await expect.poll(() => state.files.has('2024回憶/photo.jpg')).toBe(true);
  await expect(strip).toHaveCount(0);
});

test('animated preview opens, changes photos and closes back onto the grid', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fixture(page, false, Array.from({ length: 12 }, (_, index) => `photo-${index}.jpg`)); await page.goto('/');
  // 連點排序會略過前一段轉場，不該留下錯誤或卡住畫面。
  await page.getByRole('button', { name: '名稱', exact: true }).click();
  await page.getByRole('button', { name: '改為遞增' }).click();
  await expect(page.getByRole('button', { name: '改為遞減' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-tile-transition');

  await page.getByRole('button', { name: '預覽媒體 photo-0.jpg', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await expect(dialog.getByText('3 / 12', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.lightbox')).toHaveCount(0);

  const last = page.getByRole('button', { name: /^預覽媒體/ }).nth(2);
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  expect(await page.locator('[data-media-key]').evaluateAll(tiles => tiles.filter(tile => getComputedStyle(tile).opacity !== '1').length)).toBe(0);

  await last.click(); await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(page.locator('.lightbox')).toHaveCount(0);
  await expect(page).toHaveURL('/');
  expect(errors).toEqual([]);
});

test('preview zoom resets between photos and extra clicks do not close it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fixture(page, false, Array.from({ length: 4 }, (_, index) => `photo-${index}.jpg`)); await page.goto('/');
  const dialog = page.getByRole('dialog');
  const current = page.locator('.lightbox-slide[data-current] .lightbox-media');
  // offsetWidth 是整數，比例取到小數第二位再比較。
  const scale = () => current.evaluate(element => Math.round(element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth * 100) / 100);

  // 連點縮圖只會打開預覽，第二下不會把它關掉或放大。
  await page.getByRole('button', { name: /^預覽媒體/ }).first().dblclick();
  await expect(dialog).toBeVisible();
  await expect.poll(scale).toBe(1);

  await page.keyboard.press('+');
  await expect.poll(scale).toBeGreaterThan(1.2);
  await page.keyboard.press('Escape');
  await expect.poll(scale).toBe(1);
  await expect(dialog).toBeVisible();

  await page.keyboard.press('+');
  await expect.poll(scale).toBeGreaterThan(1.2);
  await dialog.getByRole('button', { name: '下一個', exact: true }).click();
  await expect(dialog.getByText('2 / 4', { exact: true })).toBeVisible();
  await expect.poll(scale).toBe(1);
  await dialog.getByRole('button', { name: '上一個', exact: true }).click();
  await expect(dialog.getByText('1 / 4', { exact: true })).toBeVisible();
  await expect.poll(scale).toBe(1);

  // 到最後一張仍在原處多點幾下，不會點到背景。
  const next = (await dialog.getByRole('button', { name: '下一個', exact: true }).boundingBox())!;
  for (let index = 0; index < 6; index++) await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
  await expect(dialog.getByText('4 / 4', { exact: true })).toBeVisible();
});

test('dialogs keep their width and dock actions stay on screen', async ({ page }) => {
  await fixture(page); await page.setViewportSize({ width: 1280, height: 800 }); await page.goto('/');
  await page.getByRole('button', { name: '啟用管理模式' }).click();
  await expect(page.getByLabel('管理密碼', { exact: true })).toBeVisible();
  expect((await page.getByRole('dialog').boundingBox())!.width).toBeLessThanOrEqual(480);
  await page.keyboard.press('Escape');
  await login(page);

  const article = page.locator('article').filter({ has: page.getByText('photo.jpg', { exact: true }) });
  await article.hover(); await article.getByRole('button', { name: '選取 photo.jpg', exact: true }).click();
  for (const width of [320, 360, 768]) {
    await page.setViewportSize({ width, height: 640 });
    const remove = (await page.getByRole('button', { name: '刪除', exact: true }).boundingBox())!;
    expect(remove.x + remove.width).toBeLessThanOrEqual(width);
  }

  // 橫向手機放不下整個視窗，確認按鈕仍要直接看得到。
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole('button', { name: '移動', exact: true }).click();
  await expect(page.getByRole('button', { name: '2025旅行，進入資料夾' })).toBeVisible();
  await expect(page.getByRole('button', { name: '移動到這裡' })).toBeInViewport({ ratio: 1 });
});

test('reloading a long folder returns to the same place', async ({ page }) => {
  await fixture(page, true); await page.goto('/');
  await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(55);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const before = await page.evaluate(() => window.scrollY);
  await page.getByRole('button', { name: /^預覽媒體/ }).last().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.reload();
  await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(55);
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThan(20);
});

test('returning after a change inside a folder keeps the search and position of the album', async ({ page }) => {
  const state = await fixture(page);
  for (let index = 0; index < 40; index++) state.files.set(`trip-${index}.jpg`, photo(`trip-${index}.jpg`));
  state.files.set('2025旅行/trip.jpg', photo('2025旅行/trip.jpg'));
  state.folders.add('trip 相簿'); state.files.set('trip 相簿/inside.jpg', photo('trip 相簿/inside.jpg'));
  await page.goto('/'); await login(page);
  const folder = page.getByRole('button', { name: '開啟資料夾 trip 相簿', exact: true });
  const deleteInside = async (name: string) => {
    await more(page, name);
    await page.getByRole('menuitem', { name: '刪除', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '刪除', exact: true }).click();
    await expect.poll(() => state.files.has(`trip 相簿/${name}`)).toBe(false);
    await expect(page.getByRole('button', { name: `預覽媒體 ${name}`, exact: true })).toHaveCount(0);
  };
  for (const [name, leave] of [
    ['inside.jpg', () => page.getByRole('button', { name: /^返回上一層/ }).click()],
    ['second.jpg', () => page.goBack()],
  ] as const) {
    state.files.set(`trip 相簿/${name}`, photo(`trip 相簿/${name}`));
    await page.getByRole('searchbox').fill('trip');
    await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(40);
    await page.evaluate(() => window.scrollTo(0, 500));
    const before = await page.evaluate(() => window.scrollY);
    await folder.evaluate((element: HTMLElement) => element.click());
    await deleteInside(name);
    await leave();
    await expect(page.getByRole('searchbox')).toHaveValue('trip');
    await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(40);
    await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThan(20);
  }
});

test('select all skips folders inside a collapsed year', async ({ page }) => {
  await fixture(page); await page.goto('/'); await login(page);
  await expect(page.getByRole('button', { name: '開啟資料夾 2024回憶' })).toBeVisible();
  const all = await page.locator('article').count();
  await page.getByRole('button', { name: /^2024/ }).click();
  await expect(page.getByRole('button', { name: '開啟資料夾 2024回憶' })).toHaveCount(0);
  const visible = await page.locator('article').count();
  expect(visible).toBeLessThan(all);
  await page.keyboard.press('Control+a');
  await expect(page.getByRole('toolbar', { name: '已選取項目的操作' })).toContainText(`${visible} 項`);
});

test('search reveals collapsed folders and finds media on later pages', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('familyAlbum.folderGroups.collapsed', '{"2024":true}'));
  await fixture(page, true);
  await page.goto('/');
  // Pages arrive oldest first; the newest photo must still be on top without scrolling.
  await expect(page.locator('article button[aria-label^="預覽媒體"]').first()).toHaveAttribute('aria-label', '預覽媒體 extra-51.jpg');
  await expect(page.locator('article button[aria-label^="預覽媒體"]')).toHaveCount(55);
  const search = page.getByRole('searchbox', { name: '搜尋資料夾與媒體' });
  await search.fill('2024');
  await expect(page.getByRole('button', { name: '開啟資料夾 2024回憶' })).toBeVisible();
  await search.fill('extra-51');
  await expect(page.getByRole('button', { name: '預覽媒體 extra-51.jpg' })).toBeVisible();
});

test('password management, create, rename, retry failed move and reach the second level', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/'); await login(page);
  await page.getByRole('button', { name: '新增', exact: false }).click();
  await page.getByRole('menuitem', { name: '建立資料夾' }).click();
  await page.getByLabel('資料夾名稱', { exact: true }).fill('新相簿');
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByRole('button', { name: '開啟資料夾 新相簿' })).toBeVisible();
  await more(page, 'photo.jpg');
  await page.getByRole('menuitem', { name: '重新命名' }).click();
  await page.getByLabel('新名稱', { exact: true }).fill('renamed');
  await page.getByRole('dialog').getByRole('button', { name: '確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '預覽媒體 renamed.jpg' })).toBeVisible();
  await more(page, 'renamed.jpg'); await page.getByRole('menuitem', { name: /移動$/ }).click();
  await page.getByRole('button', { name: '2025旅行，進入資料夾' }).click();
  await page.getByRole('button', { name: '目的地，進入資料夾' }).click();
  state.failNextMove(); await page.getByRole('button', { name: '移動到這裡' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '移動到這裡' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.files.has('2025旅行/目的地/renamed.jpg')).toBe(true);
  await page.getByRole('button', { name: '退出管理' }).click();
  await expect(page.getByRole('button', { name: '啟用管理模式' })).toBeVisible();
});

test('a rejected password shows the remaining attempts under the field', async ({ page }) => {
  await fixture(page);
  // Answer validation here so the shared server's failure counter stays untouched.
  await page.route('**/api/media', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({ status: 401, json: { error: 'Unauthorized', remainingAttempts: 4 } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '啟用管理模式' }).click();
  await page.getByLabel('管理密碼', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: '確認' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('管理密碼不正確，還有 4 次機會。');
  await expect(page.getByLabel('管理密碼', { exact: true })).toHaveAttribute('aria-invalid', 'true');
});

test('a failed move explains why above the open dialog', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/'); await login(page);
  await more(page, 'photo.jpg'); await page.getByRole('menuitem', { name: /移動$/ }).click();
  await page.getByRole('button', { name: '2025旅行，進入資料夾' }).click();
  state.failNextMove(); await page.getByRole('button', { name: '移動到這裡' }).click();
  const toast = page.getByRole('status').filter({ hasText: '目的地已有同名資料夾' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  // Visibility alone ignores stacking. The toast must be painted on top, yet let clicks through
  // to the controls it covers, such as the close button of a preview.
  await expect.poll(() => toast.evaluate((element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const hit = () => element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    const capturesClicks = hit();
    element.style.pointerEvents = 'auto';
    const paintedOnTop = hit();
    element.style.pointerEvents = '';
    return { paintedOnTop, capturesClicks };
  })).toEqual({ paintedOnTop: true, capturesClicks: false });
});

test('upload, then delete moves media to the trash only after confirmation', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/'); await login(page);
  await page.locator('input[type=file]').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64') });
  await expect(page.getByRole('button', { name: '預覽媒體 uploaded.png' })).toBeVisible();
  await more(page, 'uploaded.png'); await page.getByRole('menuitem', { name: /刪除$/ }).click();
  const confirmation = page.getByRole('dialog', { name: '刪除項目', exact: true });
  await expect(confirmation).toContainText('保留期內可從垃圾桶還原');
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('button', { name: '預覽媒體 uploaded.png' })).toBeVisible();
  expect(state.mutations).not.toContain('batch-delete');
  await more(page, 'uploaded.png'); await page.getByRole('menuitem', { name: /刪除$/ }).click();
  await confirmation.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '已將 1 個媒體移入垃圾桶' })).toBeVisible();
  await expect(page.getByRole('button', { name: '預覽媒體 uploaded.png' })).toHaveCount(0);
  expect(state.files.has('uploaded.png')).toBe(false);
  expect([...state.trash.values()].some(item => item.originalKey === 'uploaded.png')).toBe(true);
});

test('trash appears only in management mode, previews media and restores safely', async ({ page }, testInfo) => {
  const state = await fixture(page); await page.goto('/');
  await expect(page.getByRole('button', { name: '開啟垃圾桶' })).toHaveCount(0);
  await login(page);
  await more(page, 'photo.jpg'); await page.getByRole('menuitem', { name: /刪除$/ }).click();
  await page.getByRole('dialog', { name: '刪除項目', exact: true }).getByRole('button', { name: '刪除', exact: true }).click();
  await expect.poll(() => state.trash.size).toBe(1);
  await page.getByRole('button', { name: '開啟垃圾桶' }).click();
  const panel = page.getByRole('dialog', { name: '垃圾桶', exact: true });
  await expect(panel).toBeVisible(); await expect(panel).toContainText('保留 15 天');
  await panel.getByRole('button', { name: '預覽垃圾桶媒體 photo.jpg' }).click();
  const preview = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '關閉', exact: true }) });
  await expect(preview).toBeVisible();
  await preview.getByRole('button', { name: '關閉', exact: true }).click();
  await expect(panel.getByRole('button', { name: '預覽垃圾桶媒體 photo.jpg' })).toBeFocused();
  // 返回鍵只關閉預覽，垃圾桶還開著。
  await panel.getByRole('button', { name: '預覽垃圾桶媒體 photo.jpg' }).click();
  await expect(preview).toBeVisible();
  await page.goBack();
  await expect(preview).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.screenshot({ path: `.cache/${testInfo.project.name}-trash.png` });
  await panel.getByRole('checkbox', { name: '選取垃圾桶媒體 photo.jpg' }).check();
  state.files.set('photo.jpg', photo('photo.jpg'));
  await panel.getByRole('button', { name: '還原', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('同名'); expect(state.trash.size).toBe(1);
  state.files.delete('photo.jpg');
  await panel.getByRole('button', { name: '還原', exact: true }).click();
  await expect(panel).toContainText('垃圾桶是空的'); expect(state.files.has('photo.jpg')).toBe(true);
  await panel.getByRole('button', { name: '關閉垃圾桶' }).click();
  await expect(page.getByRole('button', { name: '開啟垃圾桶' })).toBeFocused();
  await page.getByRole('button', { name: '退出管理' }).click();
  await expect(page.getByRole('button', { name: '開啟垃圾桶' })).toHaveCount(0);
});

test('trash paginates and permanent deletion requires confirmation', async ({ page }, testInfo) => {
  const state = await fixture(page);
  const now = Date.now();
  for (let index = 0; index < 17; index++) {
    const originalKey = `long-${index}-${'旅行'.repeat(40)}.jpg`;
    const key = `.family-album-trash/${now + 15 * 86400000}/${now}-01234567-1234-4234-8234-012345678901/${originalKey}`;
    state.trash.set(key, { ...photo(originalKey), key, originalKey, trashedAt: new Date(now).toISOString(), expiresAt: new Date(now + 15 * 86400000).toISOString() });
  }
  await page.goto('/'); await login(page); await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: '開啟垃圾桶' }).click();
  const panel = page.getByRole('dialog', { name: '垃圾桶', exact: true });
  await expect(panel.getByRole('checkbox')).toHaveCount(4);
  for (let pageIndex = 0; pageIndex < 4; pageIndex++) await panel.getByRole('button', { name: '載入更多垃圾桶媒體' }).click();
  await expect(panel.getByRole('checkbox')).toHaveCount(17);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await panel.getByRole('button', { name: '全選', exact: true }).click();
  await panel.getByRole('button', { name: '永久刪除', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '永久刪除', exact: true });
  await confirmation.getByRole('button', { name: '取消', exact: true }).click(); expect(state.trash.size).toBe(17);
  await panel.getByRole('button', { name: '永久刪除', exact: true }).click();
  await page.getByRole('dialog', { name: '永久刪除', exact: true }).getByRole('button', { name: '永久刪除', exact: true }).click();
  await expect(panel).toContainText('垃圾桶是空的'); expect(state.trash.size).toBe(0);
  expect(state.mutations.filter(action => action === 'trash-delete')).toHaveLength(2);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.screenshot({ path: `.cache/${testInfo.project.name}-trash-narrow.png` });
});

test('real upload creates a smaller preview, hides discarded media and revokes the session', async ({ page }) => {
  await page.goto('/');
  await login(page);
  const cookie = (await page.context().cookies()).find(item => item.name === '__Host-album');
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
  expect(await page.evaluate(() => sessionStorage.getItem('adminToken'))).toBeNull();

  const id = 'real-' + crypto.randomUUID();
  const sent = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/upload'));
  const result = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/api/upload'));
  await page.locator('input[type=file]').evaluate((input: HTMLInputElement, name) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = image.data[i+1] = image.data[i+2] = Math.random() * 256;
      image.data[i+3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return new Promise<void>(resolve => canvas.toBlob(blob => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob!], name + '.jpg', { type: 'image/jpeg' }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      resolve();
    }, 'image/jpeg', 0.95));
  }, id);
  const token = (await sent).headers()['x-admin-token'];
  expect(token).toMatch(/^session\./);
  const headers = { 'x-admin-token': token };
  const { media: [file] } = await (await result).json();
  expect(file.thumbnailUrl).toBeTruthy();
  const thumbnail = await page.request.get(file.thumbnailUrl);
  expect(thumbnail.status()).toBe(200);
  expect((await thumbnail.body()).length).toBeLessThan(file.size);
  await page.request.delete('/api/media', { headers, data: { action: 'batch-delete', items: [{ key: file.key, isFolder: false }] } });
  expect((await page.request.get(file.url)).status()).toBe(404);
  expect((await page.request.get(file.thumbnailUrl)).status()).toBe(404);
  const trash = await (await page.request.get('/api/trash', { headers })).json();
  const entry = trash.files.find((item: {originalKey: string}) => item.originalKey === file.key);
  expect(await page.evaluate(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image.naturalWidth;
  }, String(entry.url))).toBe(1024);
  const removed = await page.request.post('/api/trash', { headers, data: { action: 'delete', keys: [entry.key] } });
  expect((await removed.json()).completedKeys).toContain(entry.key);
  const logout = page.waitForResponse(res => res.request().postData()?.includes('"logout"') === true);
  await page.getByRole('button', { name: '退出管理' }).click();
  expect((await logout).ok()).toBeTruthy();
  expect((await page.request.get('/api/upload', { headers })).status()).toBe(401);
});
