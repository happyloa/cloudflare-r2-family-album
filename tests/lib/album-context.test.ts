// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { albumContext, beforeWrite, persistentUsage, recordBytes, withUsage } from '@/lib/album-context';
import { pruneSessions, startSession, validSession } from '@/lib/admin-session';

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

function mockStorage() {
  const rows = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => rows.get(key),
    put: async (key: string, value: unknown) => rows.set(key, value),
    delete: async (keys: string | string[]) => [keys].flat().forEach(key => rows.delete(key)),
    list: async ({ prefix }: { prefix: string }) => new Map([...rows].filter(([key]) => key.startsWith(prefix))),
  } as unknown as DurableObjectStorage;
  return { rows, storage };
}

it('binds each session to its cookie and current password, expires it and removes only stale sessions', async () => {
  vi.useFakeTimers();
  vi.stubEnv('ADMIN_ACCESS_TOKEN', 'test-only');
  const { storage, rows } = mockStorage();
  await albumContext.run({ storage, delta: 0 }, async () => {
    const url = 'https://album.test/api/media';
    const login = await startSession(new Request(url));
    const { token } = await login.json() as { token: string };
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const request = new Request(url, { headers: { cookie } });
    expect(await validSession(request, token, 'test-only')).toBe(true);
    expect(await validSession(request, token, 'rotated')).toBe(false);
    expect(await validSession(request, 'session.other', 'test-only')).toBe(false);
    vi.advanceTimersByTime(900_000);
    expect(await validSession(request, token, 'test-only')).toBe(false);
    expect(await validSession(request, '', 'test-only')).toBe(false);
    await startSession(new Request(url));
    await pruneSessions(storage);
    expect(rows.size).toBe(1);
  });
});

it('reuses durable totals, reconciles daily and rescans after an interrupted or uncertain write', async () => {
  vi.useFakeTimers();
  const { storage } = mockStorage();
  const scan = vi.fn(async () => ({ totalBytes: 100 }));
  const read = (force = false) => withUsage(storage, () => persistentUsage(force, scan));
  expect(await read()).toEqual({ totalBytes: 100 });
  await withUsage(storage, async () => {
    await Promise.all([beforeWrite(), beforeWrite()]);
    recordBytes(42);
    recordBytes(-8);
  });
  expect(await read()).toEqual({ totalBytes: 134 });
  expect(scan).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(86_400_000);
  expect(await read()).toEqual({ totalBytes: 100 });
  await expect(withUsage(storage, async () => {
    await beforeWrite();
    throw new Error('interrupted');
  })).rejects.toThrow('interrupted');
  await read();
  await withUsage(storage, async () => { await beforeWrite(); recordBytes(); });
  await read();
  await read(true);
  expect(scan).toHaveBeenCalledTimes(5);
});
