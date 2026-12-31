import assert from 'node:assert/strict';
import { createIsolatedWorker, testBindings } from './isolated-worker.mjs';

const mf = createIsolatedWorker();
const api = (path, method, body, token = testBindings.ADMIN_ACCESS_TOKEN) => mf.dispatchFetch(`https://album.test${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
try {
  const bucket = await mf.getR2Bucket('ALBUM_BUCKET');
  const contents = async () => Object.fromEntries(await Promise.all(
    (await bucket.list()).objects.map(async object => [object.key, await (await bucket.get(object.key)).text()]),
  ));
  // Security headers come from next.config.mjs. Without it every other check here still passes.
  for (const path of ['/', '/api/media?limit=0']) {
    const headers = (await mf.dispatchFetch(`https://album.test${path}`)).headers;
    const csp = headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'"), `${path} is missing its Content-Security-Policy`);
    assert.ok(!csp.includes('unsafe-eval'), `${path} allows unsafe-eval in a production build`);
    assert.equal(headers.get('x-frame-options'), 'DENY', path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(headers.get('referrer-policy'), 'no-referrer', path);
  }

  const login = await api('/api/media', 'POST', { action: 'validate' });
  assert.equal(login.status, 200, await login.clone().text());
  const { token } = await login.json();
  const setCookie = login.headers.get('set-cookie');
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=900']) assert.ok(setCookie.includes(flag));
  const cookie = setCookie.split(';')[0];
  const session = (path, options = {}) => mf.dispatchFetch('https://album.test' + path, {
    ...options, headers: { cookie, 'x-admin-token': token, ...options.headers },
  });
  assert.equal((await api('/api/upload', 'GET', null, token)).status, 401);
  assert.equal((await session('/api/upload')).status, 200);
  assert.equal((await session('/api/upload', { headers: { origin: 'https://other.test' } })).status, 403);

  await bucket.put('a.jpg', 'A-original', { httpMetadata: { contentType: 'image/jpeg' } });
  await bucket.put('c.jpg', 'C-unique');

  assert.equal((await api('/api/media', 'PATCH', { action: 'rename', key: 'a.jpg', newName: 'b' }, 'wrong')).status, 401);
  assert.equal((await contents())['a.jpg'], 'A-original');

  // Three renames that touch the same names arrive together. The coordinator runs them one at a time,
  // so whatever the order, each file's content survives exactly once and nothing is overwritten.
  const responses = await Promise.all([
    api('/api/media', 'PATCH', { action: 'rename', key: 'a.jpg', newName: 'b' }),
    api('/api/media', 'PATCH', { action: 'rename', key: 'a.jpg', newName: 'd' }),
    api('/api/media', 'PATCH', { action: 'rename', key: 'c.jpg', newName: 'a' }),
  ]);
  for (const response of responses) assert.ok([200, 404].includes(response.status), `unexpected status ${response.status}`);
  assert.deepEqual(Object.values(await contents()).sort((a, b) => a.localeCompare(b)), ['A-original', 'C-unique']);
  const renamed = Object.entries(await contents()).find(([, value]) => value === 'A-original')[0];
  assert.equal((await bucket.head(renamed)).httpMetadata.contentType, 'image/jpeg', 'a copy must keep the stored Content-Type');

  // Exercise real routing, authentication and the R2 binding, beyond browser route mocks.
  assert.equal((await api('/api/media', 'POST', { action: 'create-folder', name: 'trip' })).status, 200);
  const usage = async () => (await (await session('/api/media/usage')).json()).totalBytes;
  const baseline = await usage();
  assert.equal(baseline, 18);
  const form = new FormData();
  form.append('thumb-0', new File([new Uint8Array([255, 216, 255, 1])], 'tiny.jpg', { type: 'image/jpeg' }));
  form.append('files', new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'photo.png', { type: 'image/png' }));
  form.append('path', 'trip');
  const uploadRequest = new Request('https://album.test/api/upload', {
    method: 'POST', headers: { 'x-admin-token': testBindings.ADMIN_ACCESS_TOKEN }, body: form,
  });
  // Node and Miniflare use different FormData classes. Send the encoded multipart bytes.
  const upload = await mf.dispatchFetch(uploadRequest.url, {
    method: 'POST', headers: uploadRequest.headers, body: await uploadRequest.arrayBuffer(),
  });
  const uploadResult = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(uploadResult));
  const uploaded = uploadResult.media[0].key;
  assert.equal(await usage(), baseline + 12);
  const listing = await (await api('/api/media?prefix=trip', 'GET')).json();
  const { thumbnailUrl, url } = listing.files[0];
  assert.ok(thumbnailUrl);
  const publicGet = path => mf.dispatchFetch('https://album.test' + path);
  const thumb = await publicGet(thumbnailUrl);
  assert.equal(thumb.status, 200);
  // Vinext re-wraps the body, so the length survives only because worker.ts restores it.
  assert.equal(thumb.headers.get('content-length'), '4');
  assert.equal((await thumb.arrayBuffer()).byteLength, 4);
  const partial = await session(url, { headers: { range: 'bytes=1-3' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 1-3/8');
  assert.equal(partial.headers.get('content-length'), '3');
  assert.equal((await partial.arrayBuffer()).byteLength, 3);
  assert.equal((await session(url, { headers: { range: 'bytes=8-' } })).status, 416);
  assert.equal((await bucket.head(uploaded)).httpMetadata.contentType, 'image/png');
  assert.equal((await api('/api/media', 'DELETE', { action: 'batch-delete', items: [{ key: uploaded, isFolder: false }] })).status, 200);
  assert.equal(await bucket.head(uploaded), null);
  const trash = await (await api('/api/trash', 'GET')).json();
  assert.equal(trash.files.length, 1);
  assert.equal((await publicGet(url)).status, 404);
  assert.equal((await publicGet(thumbnailUrl)).status, 404);
  const trashed = trash.files[0];
  assert.equal((await publicGet(trashed.url)).status, 401);
  assert.equal((await publicGet('/api/media?file=' + encodeURIComponent(trashed.key))).status, 404);
  const preview = await mf.dispatchFetch('https://album.test' + trashed.url, {
    headers: { cookie, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('cache-control'), /no-store/);
  assert.equal((await session(trashed.thumbnailUrl)).status, 200);
  assert.equal(await usage(), baseline + 12);
  assert.equal((await api('/api/trash', 'POST', { action: 'restore', keys: [trash.files[0].key] })).status, 200);
  assert.ok(await bucket.head(uploaded));
  assert.equal((await publicGet(thumbnailUrl)).status, 200);
  await api('/api/media', 'DELETE', { action: 'batch-delete', items: [{ key: uploaded, isFolder: false }] });
  const toDelete = (await (await session('/api/trash')).json()).files[0].key;
  await api('/api/trash', 'POST', { action: 'delete', keys: [toDelete] });
  assert.equal(await usage(), baseline);
  assert.equal((await bucket.list({ prefix: '.family-album-thumbs/' })).objects.length, 0);
  const logout = await session('/api/media', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }),
  });
  assert.equal(logout.status, 200);
  assert.equal((await session('/api/upload')).status, 401);

  // A slow upload holds the write queue. The password check writes nothing and must not wait behind it.
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Headers and bytes must come from the same Request: each one encodes the form with its own multipart boundary.
  const slowRequest = new Request(uploadRequest.url, {
    method: 'POST', headers: { 'x-admin-token': testBindings.ADMIN_ACCESS_TOKEN }, body: form,
  });
  const slowBytes = new Uint8Array(await slowRequest.arrayBuffer());
  const slowUpload = mf.dispatchFetch(uploadRequest.url, {
    method: 'POST', headers: slowRequest.headers, duplex: 'half',
    body: new ReadableStream({
      async start(controller) {
        controller.enqueue(slowBytes.slice(0, 40));
        await sleep(2000);
        controller.enqueue(slowBytes.slice(40));
        controller.close();
      },
    }),
  });
  await sleep(300);
  const checkStarted = Date.now();
  assert.equal((await api('/api/media', 'POST', { action: 'validate' })).status, 200);
  const checkWaited = Date.now() - checkStarted;
  assert.ok(checkWaited < 1200, `the password check waited ${checkWaited} ms behind a slow upload`);
  assert.equal((await slowUpload).status, 201);
  console.log('Built Worker mutations passed with simulated R2, including concurrent rename, upload and trash restore.');
} finally { await mf.dispose(); }
