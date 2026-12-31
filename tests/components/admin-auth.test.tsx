import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAdminAuth } from '@/components/media/hooks/useAdminAuth';

describe('admin authentication', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('uses the current token even when an action retained the fetch function before login', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ token: 'session.test' }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useAdminAuth({ pushMessage: vi.fn(), openPassword: vi.fn() }));
    const retainedFetch = result.current.authorizedFetch;
    await act(async () => { await result.current.validateAndApplyToken('correct'); });
    await retainedFetch('/api/media', { method: 'DELETE' });
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('x-admin-token')).toBe('session.test');
    expect(sessionStorage.getItem('adminToken')).toBeNull();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    await act(async () => { await retainedFetch('/api/media'); });
    expect(result.current.isAdmin).toBe(false);
  });

  it('explains why a password with characters outside Latin-1 cannot be sent', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useAdminAuth({ pushMessage: vi.fn(), openPassword: vi.fn() }));
    await act(async () => { expect(await result.current.validateAndApplyToken('家人123')).toContain('半形'); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a server failure without blaming the password', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
    const { result } = renderHook(() => useAdminAuth({ pushMessage: vi.fn(), openPassword: vi.fn() }));
    await act(async () => { expect(await result.current.validateAndApplyToken('password')).toMatch(/服務|伺服器/); });
  });

  it('cannot revive a session when logout happens during validation', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(done => { resolve = done; })));
    const { result } = renderHook(() => useAdminAuth({ pushMessage: vi.fn(), openPassword: vi.fn() }));
    let pending!: Promise<string | null>;
    act(() => { pending = result.current.validateAndApplyToken('password'); });
    act(() => result.current.clearAdminSession());
    await act(async () => { resolve(Response.json({ token: 'session.late' })); expect(await pending).not.toBeNull(); });
    expect(result.current.isAdmin).toBe(false);
  });
});
