// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { R2ActionError } from '@/lib/r2/core';

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), createFolder: vi.fn(), renameFile: vi.fn(), renameFolder: vi.fn(), moveFile: vi.fn(), moveFolder: vi.fn(), batchMove: vi.fn(), batchDelete: vi.fn(), listMedia: vi.fn() }));
vi.mock('@/lib/ensure-admin', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/r2', async () => ({ ...mocks, R2ActionError: (await import('@/lib/r2/core')).R2ActionError }));
import { GET, POST, PATCH, DELETE } from '../../app/api/media/route';

const request = (method: string, body: unknown) => new NextRequest('https://album.test/api/media', { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

describe('media API boundaries', () => {
  beforeEach(() => { for (const mock of Object.values(mocks)) mock.mockReset(); mocks.requireAdmin.mockResolvedValue(null); });

  it('allows public paginated browsing without an admin password', async () => {
    mocks.listMedia.mockResolvedValue({ prefix: '', files: [], folders: [], nextCursor: 'next' });
    const response = await GET(new NextRequest('https://album.test/api/media?limit=48&cursor=first'));
    expect(response.status).toBe(200);
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    expect(mocks.listMedia).toHaveBeenCalledWith('', { limit: 48, cursor: 'first' });
    await GET(new NextRequest('https://album.test/api/media'));
    expect(mocks.listMedia).toHaveBeenLastCalledWith('', { limit: 200, cursor: undefined });
  });

  it.each([POST, PATCH, DELETE])('requires authentication before every mutation', async handler => {
    mocks.requireAdmin.mockResolvedValue(new Response('{}', { status: 401 }));
    expect((await handler(request('POST', { action: 'validate' }))).status).toBe(401);
    expect(mocks.createFolder).not.toHaveBeenCalled();
    expect(mocks.batchDelete).not.toHaveBeenCalled();
  });

  it('rejects invalid folder names, oversized bodies and oversized batches before storage calls', async () => {
    expect((await POST(request('POST', { action: 'create-folder', name: '..' }))).status).toBe(400);
    expect((await POST(request('POST', { action: 'create-folder', name: 'a'.repeat(300000) }))).status).toBe(400);
    expect((await DELETE(request('DELETE', { action: 'batch-delete', items: Array.from({ length: 201 }, () => ({ key: 'photo.jpg' })) }))).status).toBe(400);
    expect(mocks.createFolder).not.toHaveBeenCalled(); expect(mocks.batchDelete).not.toHaveBeenCalled();
  });

  it('applies the per-request item limit and says how many items were moved before a failure', async () => {
    const items = Array.from({ length: 11 }, (_, index) => ({ key: `${index}.jpg` }));
    const tooMany = await PATCH(request('PATCH', { action: 'batch-move', items, targetPrefix: 'trip' }));
    expect(tooMany.status).toBe(400);
    expect(await tooMany.json()).toEqual({ error: '請選擇 1 到 10 個有效項目。' });
    expect(mocks.batchMove).not.toHaveBeenCalled();
    mocks.batchMove.mockImplementation(async (_items, _target, onMoved) => { onMoved('0.jpg'); throw new R2ActionError('項目已不存在', 404); });
    const partial = await PATCH(request('PATCH', { action: 'batch-move', items: items.slice(0, 2), targetPrefix: 'trip' }));
    expect(partial.status).toBe(404);
    expect(await partial.json()).toEqual({ error: '項目已不存在', completedKeys: ['0.jpg'] });
  });

  it('returns actionable destination conflicts and subtree depth errors without logging them as faults', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createFolder.mockRejectedValue(new R2ActionError('目的地已存在', 409));
    const conflict = await POST(request('POST', { action: 'create-folder', name: 'trip' }));
    expect(conflict.status).toBe(409); expect(await conflict.json()).toEqual({ error: '目的地已存在' });
    mocks.moveFolder.mockRejectedValue(new R2ActionError('子資料夾會超過兩層'));
    const invalidMove = await PATCH(request('PATCH', { action: 'move', key: 'trip', isFolder: true, targetPrefix: 'year' }));
    expect(invalidMove.status).toBe(400); expect(await invalidMove.json()).toEqual({ error: '子資料夾會超過兩層' });
    mocks.batchDelete.mockRejectedValue(new R2ActionError('項目路徑無效'));
    const invalidKey = await DELETE(request('DELETE', { action: 'batch-delete', items: [{ key: '/' }] }));
    expect(invalidKey.status).toBe(400); expect(await invalidKey.json()).toEqual({ error: '項目路徑無效' });
    expect(errors).not.toHaveBeenCalled();
    mocks.batchDelete.mockRejectedValue(new Error('R2 unavailable'));
    const fault = await DELETE(request('DELETE', { action: 'batch-delete', items: [{ key: 'photo.jpg' }] }));
    expect(fault.status).toBe(500); expect(await fault.json()).toEqual({ error: '刪除失敗' });
    expect(errors).toHaveBeenCalledTimes(1);
  });
});
