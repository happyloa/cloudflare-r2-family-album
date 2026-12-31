import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMediaActions } from '@/components/media/hooks/useMediaActions';

afterEach(cleanup);
const items = Array.from({ length: 23 }, (_, index) => ({ key: `trip/${index}.jpg`, isFolder: false }));
const setup = () => {
  const props = {
    authorizedFetch: vi.fn().mockResolvedValue(new Response('{}')),
    requestAdminToken: vi.fn().mockResolvedValue(true), confirm: vi.fn().mockResolvedValue(true),
    pushMessage: vi.fn(), loadMedia: vi.fn().mockResolvedValue(undefined),
    removeLocalItems: vi.fn(), upsertLocalItems: vi.fn(), currentPrefix: 'trip',
    files: items.map(({ key }) => ({ key, url: `/${key}`, type: 'image' as const })), folders: [],
    onTrashChanged: vi.fn(), onContentChanged: vi.fn(),
  };
  return { props, ...renderHook(() => useMediaActions(props)) };
};
it.each([
  { serverName: 'photo.jpg', message: '已更新名稱' },
  { serverName: 'photo (2).jpg', message: '已更新名稱為「photo (2).jpg」' },
])('reports the renamed file as $serverName without its upload id', async ({ serverName, message }) => {
  const { props, result } = setup();
  const id = '1791115824360-0b5c1c5e-6f0e-4b0e-9d0f-3a1f5c7e9b21-';
  const media = { key: `trip/${id}${serverName}`, url: '/test-media/photo', type: 'image' };
  props.authorizedFetch.mockResolvedValueOnce(Response.json({ media }));
  await act(() => result.current.openRename({ key: `trip/${id}old.jpg`, isFolder: false }));
  await act(() => result.current.handleRename('photo.jpg'));
  expect(props.pushMessage).toHaveBeenLastCalledWith(message, 'success');
});
it('moves a large selection in bounded requests while keeping same-parent items in place', async () => {
  const { props, result } = setup();
  const moved = await result.current.handleMove([...items, { key: 'destination/stays.jpg', isFolder: false }], 'destination');
  expect(moved).toBe(true);
  expect(props.authorizedFetch.mock.calls.map(([, init]) => JSON.parse(init.body).items.length)).toEqual([10, 10, 3]);
  expect(props.removeLocalItems).toHaveBeenCalledExactlyOnceWith(items);
  expect(props.loadMedia).toHaveBeenCalledOnce();
});
it('stops moving after a failed chunk and reports only confirmed earlier progress', async () => {
  const { props, result } = setup();
  props.authorizedFetch.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(JSON.stringify({ error: 'destination conflict' }), { status: 409 }));
  const onCompleted = vi.fn();
  expect(await result.current.handleMove(items, 'destination', onCompleted)).toBe(false);
  expect(props.authorizedFetch).toHaveBeenCalledTimes(2);
  // 只回報確定已移走的第一批，呼叫端據此從待移動清單拿掉
  expect(onCompleted).toHaveBeenCalledExactlyOnceWith(items.slice(0, 10));
  expect(props.pushMessage).toHaveBeenCalledWith('先前已移動 10 個項目。destination conflict', 'error');
  // 沒確認的項目先放回畫面，對帳時讀的是當下開著的資料夾。
  expect(props.upsertLocalItems).toHaveBeenCalledExactlyOnceWith({ files: props.files.slice(10), folders: [], prefix: 'trip' });
  expect(props.loadMedia).toHaveBeenCalledWith(undefined, { silent: true });
});
it('counts the items the server moved before a batch failed halfway', async () => {
  const { props, result } = setup();
  const completedKeys = items.slice(0, 3).map(item => item.key);
  props.authorizedFetch.mockResolvedValueOnce(Response.json({ error: '項目已不存在', completedKeys }, { status: 404 }));
  const onCompleted = vi.fn();
  expect(await result.current.handleMove(items, 'destination', onCompleted)).toBe(false);
  expect(onCompleted).toHaveBeenCalledExactlyOnceWith(items.slice(0, 3));
  expect(props.pushMessage).toHaveBeenCalledWith('先前已移動 3 個項目。項目已不存在', 'error');
  expect(props.upsertLocalItems).toHaveBeenCalledExactlyOnceWith({ files: props.files.slice(3), folders: [], prefix: 'trip' });
  expect(props.onContentChanged).toHaveBeenCalledWith(['trip', 'destination']);
});
it('puts items back and reconciles when the connection drops', async () => {
  const { props, result } = setup();
  props.authorizedFetch.mockRejectedValueOnce(new TypeError('network'));
  await result.current.handleDelete(items.slice(0, 2));
  expect(props.pushMessage).toHaveBeenCalledWith('刪除時發生錯誤，請重新整理清單確認結果。', 'error');
  expect(props.upsertLocalItems).toHaveBeenCalledExactlyOnceWith({ files: props.files.slice(0, 2), folders: [], prefix: 'trip' });
  expect(props.onContentChanged).toHaveBeenCalledWith(['trip']);
  expect(props.onTrashChanged).toHaveBeenCalledOnce();
});
it('names the item when only one is deleted', async () => {
  const { props, result } = setup();
  await result.current.handleDelete([{ key: 'trip/1791115824360-0b5c1c5e-6f0e-4b0e-9d0f-3a1f5c7e9b21-beach.jpg', isFolder: false }]);
  expect(props.confirm.mock.calls[0][0].message).toBe('將「beach.jpg」移入垃圾桶？保留期內可從垃圾桶還原。');
  await result.current.handleDelete([{ key: 'trip/day-1', isFolder: true }]);
  expect(props.confirm.mock.calls[1][0]).toMatchObject({ confirmLabel: '移除資料夾', message: expect.stringContaining('「day-1」') });
});
it('moves a larger selection to trash in bounded requests as soon as it is confirmed', async () => {
  const { props, result } = setup();
  await result.current.handleDelete(items);
  expect(props.confirm.mock.calls[0][0].message).toContain('將 23 個媒體移入垃圾桶');
  expect(props.removeLocalItems).toHaveBeenCalledExactlyOnceWith(items);
  expect(props.authorizedFetch.mock.calls.map(([, init]) => JSON.parse(init.body).items.length)).toEqual([10, 10, 3]);
  expect(props.pushMessage).toHaveBeenCalledWith('已將 23 個媒體移入垃圾桶', 'success');
  expect(props.onTrashChanged).toHaveBeenCalledOnce();
});
it.each([
  { step: 'the password prompt', decline: 'requestAdminToken' as const },
  { step: 'the confirmation', decline: 'confirm' as const },
])('leaves the album untouched when $step is declined', async ({ decline }) => {
  const { props, result } = setup();
  props[decline].mockResolvedValue(false);
  await result.current.handleDelete(items);
  expect(props.removeLocalItems).not.toHaveBeenCalled();
  expect(props.authorizedFetch).not.toHaveBeenCalled();
});
it('warns that a removed folder cannot be restored from the trash', async () => {
  const { props, result } = setup();
  await result.current.handleDelete([{ key: 'trip/day-1', isFolder: true }]);
  expect(props.confirm.mock.calls[0][0].message).toContain('資料夾移除後無法還原');
  expect(props.pushMessage).toHaveBeenCalledWith('已移除資料夾，內容已移到上一層', 'success');
});
it('stops after a failed chunk and reloads confirmed storage state after partial progress', async () => {
  const { props, result } = setup();
  props.authorizedFetch.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(JSON.stringify({ error: 'simulated failure' }), { status: 500 }));
  await result.current.handleDelete(items);
  expect(props.authorizedFetch).toHaveBeenCalledTimes(2);
  expect(props.pushMessage).toHaveBeenCalledWith('先前已處理 10 個項目。simulated failure', 'error');
  expect(props.loadMedia).toHaveBeenCalledWith(undefined, { silent: true });
  expect(props.onTrashChanged).toHaveBeenCalledOnce();
});
