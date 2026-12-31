// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), purgeExpiredTrash: vi.fn() }));
vi.mock('vinext/server/fetch-handler', () => ({ default: { fetch: mocks.fetch } }));
vi.mock('@/lib/r2/trash', () => ({ purgeExpiredTrash: mocks.purgeExpiredTrash }));
import worker, { AlbumMutations } from '../../worker';

const ctx = {} as ExecutionContext;
const controller = {} as ScheduledController;
const coordinator = { fetch: vi.fn(), cleanup: vi.fn() };
const getByName = vi.fn(() => coordinator);
const env = { ALBUM_MUTATIONS: { getByName } } as unknown as Parameters<typeof worker.fetch>[1];

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(async () => new Response(null)); mocks.purgeExpiredTrash.mockReset();
  coordinator.fetch.mockReset().mockImplementation(async () => new Response(null)); coordinator.cleanup.mockReset(); getByName.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

it('keeps public browsing outside the mutation queue and coordinates all writes', async () => {
  const browsing = new Request('https://album.test/api/media');
  await worker.fetch(browsing, env, ctx);
  expect(mocks.fetch).toHaveBeenCalledWith(browsing, env, ctx);
  expect(getByName).not.toHaveBeenCalled();
  for (const [path, method] of [['/api/media', 'PATCH'], ['/api/upload', 'POST'], ['/api/trash', 'DELETE'], ['/api/%6dedia/', 'PATCH'], ['/api/media/usage?force=true', 'GET'], ['/api/upload', 'GET'], ['/api/trash', 'GET'], ['/%61pi/trash', 'GET']]) {
    const request = new Request(`https://album.test${path}`, { method });
    await worker.fetch(request, env, ctx);
    expect(coordinator.fetch).toHaveBeenLastCalledWith(request);
  }
  expect(getByName).toHaveBeenLastCalledWith('album');
});

it('awaits coordinated cleanup and reports failures to the scheduler', async () => {
  coordinator.cleanup.mockResolvedValueOnce(7).mockRejectedValueOnce(new Error('simulated R2 failure'));
  await worker.scheduled(controller, env);
  expect(console.log).toHaveBeenCalledWith(JSON.stringify({ event: 'trash_cleanup', deleted: 7 }));
  await expect(worker.scheduled(controller, env)).rejects.toThrow('simulated R2 failure');
});

it('serializes mutations and scheduled cleanup, releases failures and lets reads proceed', async () => {
  const object = new AlbumMutations({ storage: { get: async () => undefined, list: async () => new Map() } } as unknown as DurableObjectState, env);
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const events: string[] = [];
  mocks.fetch.mockImplementation(async (request: Request) => {
    events.push(request.method);
    if (request.method === 'PATCH') { await blocked; throw new Error('copy failed'); }
    return new Response('ok');
  });
  mocks.purgeExpiredTrash.mockImplementation(async () => { events.push('cleanup'); return 1; });
  const first = object.fetch(new Request('https://album.test/api/media', { method: 'PATCH' }));
  const failed = expect(first).rejects.toThrow('copy failed');
  const second = object.fetch(new Request('https://album.test/api/trash', { method: 'DELETE' }));
  const cleanup = object.cleanup();
  await object.fetch(new Request('https://album.test/api/trash'));
  await vi.waitFor(() => expect(events).toEqual(['GET', 'PATCH']));
  release();
  await failed; await second; await cleanup;
  expect(events).toEqual(['GET', 'PATCH', 'DELETE', 'cleanup']);
});

it('keeps the usage query behind pending writes even when its path is encoded', async () => {
  const object = new AlbumMutations({ storage: { get: async () => undefined, list: async () => new Map() } } as unknown as DurableObjectState, env);
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const events: string[] = [];
  mocks.fetch.mockImplementation(async (request: Request) => {
    events.push(request.method);
    if (request.method === 'PATCH') await blocked;
    return new Response('ok');
  });
  const write = object.fetch(new Request('https://album.test/api/media', { method: 'PATCH' }));
  const usage = object.fetch(new Request('https://album.test/api//media/us%61ge/'));
  await vi.waitFor(() => expect(events).toEqual(['PATCH']));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(events).toEqual(['PATCH']);
  release();
  await write; await usage;
  expect(events).toEqual(['PATCH', 'GET']);
});

it('sends a body with a known length through a fixed-length stream', async () => {
  const lengths: number[] = [];
  vi.stubGlobal('FixedLengthStream', class extends TransformStream { constructor(length: number) { super(); lengths.push(length); } });
  mocks.fetch.mockResolvedValueOnce(new Response('photo', { status: 206, headers: { 'Content-Length': '5', 'Content-Range': 'bytes 0-4/9' } }));
  const response = await worker.fetch(new Request('https://album.test/api/media?file=a.jpg'), env, ctx);
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 0-4/9');
  expect(await response.text()).toBe('photo');
  expect(lengths).toEqual([5]);
  vi.unstubAllGlobals();
});

it('coordinates every API read except public browsing, however the slashes are written', async () => {
  for (const path of ['//api/trash', '/api//trash', '/api/trash//', '/api//media/usage', '/api/media//usage', '/api/a-route-added-later']) {
    const request = new Request(`https://album.test${path}`);
    await worker.fetch(request, env, ctx);
    expect(coordinator.fetch).toHaveBeenLastCalledWith(request);
  }
  coordinator.fetch.mockClear();
  for (const path of ['/', '/api/media', '/api/media/', '//api/media', '/api/media?prefix=trip', '/_next/static/app.js', '/apiary']) {
    await worker.fetch(new Request(`https://album.test${path}`), env, ctx);
  }
  expect(coordinator.fetch).not.toHaveBeenCalled();
});
