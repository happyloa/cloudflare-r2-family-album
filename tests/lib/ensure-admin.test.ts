// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('admin password validation', () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.stubEnv('ADMIN_ACCESS_TOKEN', 'test-password'); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const request = (token: string, ip = '192.0.2.1') => new Request('https://album.test', { headers: { 'x-admin-token': token, 'cf-connecting-ip': ip } });

  it('accepts the password and rejects both same-length and different-length incorrect passwords', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    expect(await requireAdmin(request('test-password'))).toBeNull();
    expect((await requireAdmin(request('wrong-password')))?.status).toBe(401);
    expect((await requireAdmin(request('short')))?.status).toBe(401);
  });

  it('limits repeated failures and permits validation after the window expires', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    for (let attempt = 0; attempt < 4; attempt++) expect((await requireAdmin(request('wrong')))?.status).toBe(401);
    expect((await requireAdmin(request('wrong')))?.status).toBe(429);
    expect((await requireAdmin(request('test-password')))?.status).toBe(429);
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(await requireAdmin(request('test-password'))).toBeNull();
  });

  it('resets the failure count after a successful validation', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    for (let attempt = 0; attempt < 4; attempt++) await requireAdmin(request('wrong'));
    expect(await requireAdmin(request('test-password'))).toBeNull();
    expect(await (await requireAdmin(request('wrong')))?.json()).toEqual({ error: 'Unauthorized', remainingAttempts: 4 });
  });

  it('does not count requests without a password as guesses', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    for (let attempt = 0; attempt < 6; attempt++) expect((await requireAdmin(request('')))?.status).toBe(401);
    expect(await requireAdmin(request('test-password'))).toBeNull();
  });

  it('counts every address of one IPv6 /64 as the same source', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    for (const ip of ['2001:db8:0:7::1', '2001:db8:0:7::2', '2001:0db8:0000:0007:aaaa:bbbb:cccc:dddd', '2001:DB8:0:7:1::']) {
      expect((await requireAdmin(request('wrong', ip)))?.status).toBe(401);
    }
    expect((await requireAdmin(request('wrong', '2001:db8:0:7::5')))?.status).toBe(429);
    expect((await requireAdmin(request('test-password', '2001:db8:0:7:9::6')))?.status).toBe(429);
    expect(await requireAdmin(request('test-password', '2001:db8:0:8::1'))).toBeNull();
  });

  it('keeps a signed-in session working while its network is locked out by wrong passwords', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    const { startSession } = await import('@/lib/admin-session');
    const { albumContext } = await import('@/lib/album-context');
    const entries = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => entries.get(key),
      put: async (key: string, value: unknown) => { entries.set(key, value); },
      delete: async (key: string) => entries.delete(key),
    } as unknown as DurableObjectStorage;
    await albumContext.run({ storage, delta: 0 }, async () => {
      const login = await startSession(request('test-password'));
      const { token } = await login.json() as { token: string };
      const cookie = login.headers.get('set-cookie')!.split(';')[0];
      const withSession = (value: string) => new Request('https://album.test', {
        headers: { 'x-admin-token': value, cookie, 'cf-connecting-ip': '192.0.2.1' },
      });
      for (let attempt = 0; attempt < 5; attempt++) await requireAdmin(request('wrong'));
      expect((await requireAdmin(request('test-password')))?.status).toBe(429);
      expect(await requireAdmin(withSession(token))).toBeNull();
      expect((await requireAdmin(withSession('session.guess')))?.status).toBe(401);
    });
  });

  it('rejects new sources before checking the password while the tracker is full', async () => {
    const { requireAdmin } = await import('@/lib/ensure-admin');
    for (let index = 0; index < 4096; index++) await requireAdmin(request('wrong', `10.${index >> 8}.${index & 255}.1`));
    expect((await requireAdmin(request('test-password', '203.0.113.9')))?.status).toBe(429);
    // 已記錄的來源照常驗證；過期項目清掉後新來源也能再驗證。
    expect(await requireAdmin(request('test-password', '10.0.0.1'))).toBeNull();
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(await requireAdmin(request('test-password', '203.0.113.9'))).toBeNull();
  });
});
