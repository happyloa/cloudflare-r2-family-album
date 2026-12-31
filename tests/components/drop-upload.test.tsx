import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDropUpload } from '@/components/media/hooks/useDropUpload';
import { DEFAULT_UPLOAD_LIMITS } from '@/lib/upload/constants';

const mocks = vi.hoisted(() => ({ fetchUploadLimits: vi.fn(), prepareUploadFiles: vi.fn(), needsLocationWarning: vi.fn(), uploadFiles: vi.fn() }));
vi.mock('@/lib/upload/client', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/upload/client')>(), ...mocks }));

beforeEach(() => {
  mocks.fetchUploadLimits.mockReset().mockResolvedValue({ ...DEFAULT_UPLOAD_LIMITS, maxImageSizeMB: 1 });
  mocks.prepareUploadFiles.mockReset().mockImplementation(async (files: File[]) => files);
  mocks.needsLocationWarning.mockReset().mockResolvedValue(false);
  mocks.uploadFiles.mockReset();
});
afterEach(cleanup);

const file = (name: string, type = 'image/png', size = 10) => new File([new Uint8Array(size)], name, { type });
const tooBig = () => file('big.png', 'image/png', 1024 * 1024 + 1);
const media = (key: string) => ({ key, url: `/${key}`, type: 'image' as const });
const setup = (usageBytes = 0) => {
  const props = {
    currentPrefix: 'trip', adminTokenRef: { current: 'session.test' },
    requestAdminToken: vi.fn().mockResolvedValue(true), clearAdminSession: vi.fn(), pushMessage: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true), usageBytes, refreshUsage: vi.fn(),
    loadMedia: vi.fn().mockResolvedValue(undefined), upsertLocalItems: vi.fn(), onContentChanged: vi.fn(),
  };
  return { props, ...renderHook(() => useDropUpload(props)) };
};

it('uploads what it can and names every file that was left out', async () => {
  const { props, result } = setup();
  mocks.uploadFiles.mockResolvedValue({ ok: true, status: 201, media: [media('trip/a.png')], failures: [{ name: 'b.png', error: '儲存檔案時失敗，請重試。' }], details: [] });
  await act(() => result.current.handleDroppedFiles([file('a.png'), file('b.png'), tooBig(), file('notes.pdf', 'application/pdf')]));
  expect(mocks.uploadFiles.mock.calls[0][0].files.map((item: File) => item.name)).toEqual(['a.png', 'b.png']);
  expect(result.current.uploadIssues.rejected).toBe(false);
  expect(result.current.uploadIssues.items.map(({ name, error }) => [name, error])).toEqual([
    ['b.png', '儲存檔案時失敗，請重試。'], ['notes.pdf', '不支援這種格式'], ['big.png', '超過單檔上限 1 MB'],
  ]);
  expect(props.pushMessage).toHaveBeenLastCalledWith('已上傳 1 個檔案，另有 3 個沒有上傳', 'info');
});

it('lists the files it skipped together with the ones the server rejected', async () => {
  const { result } = setup();
  mocks.uploadFiles.mockResolvedValue({ ok: false, status: 400, media: [], failures: [], details: [{ name: 'a.png', error: '檔案內容與格式不符' }] });
  await act(() => result.current.handleDroppedFiles([file('a.png'), tooBig()]));
  expect(result.current.uploadIssues).toMatchObject({ rejected: true, items: [{ name: 'a.png' }, { name: 'big.png' }] });
});

it('sends nothing when every file is over the size limit', async () => {
  const { props, result } = setup();
  await act(() => result.current.handleDroppedFiles([tooBig()]));
  expect(mocks.uploadFiles).not.toHaveBeenCalled();
  expect(result.current.uploadIssues).toMatchObject({ rejected: true, items: [{ name: 'big.png' }] });
  expect(props.pushMessage).toHaveBeenLastCalledWith(expect.stringContaining('照片 1 MB'), 'error');
});

it('sends nothing when going over the capacity limit is declined', async () => {
  const { props, result } = setup(10_000_000_000);
  props.confirm.mockResolvedValue(false);
  await act(() => result.current.handleDroppedFiles([file('a.png')]));
  expect(props.confirm.mock.calls[0][0].message).toContain('10 GB');
  expect(mocks.uploadFiles).not.toHaveBeenCalled();
  expect(result.current.uploadStatus).toBeNull();
});

it('re-reads the album and usage when the connection drops, since some files may have been stored', async () => {
  const { props, result } = setup();
  mocks.uploadFiles.mockRejectedValue(new Error('network'));
  await act(() => result.current.handleDroppedFiles([file('a.png')]));
  expect(props.onContentChanged).toHaveBeenCalledWith(['trip']);
  expect(props.loadMedia).toHaveBeenCalledWith('trip', { silent: true });
  expect(props.refreshUsage).toHaveBeenCalledOnce();
  expect(props.pushMessage).toHaveBeenLastCalledWith('上傳時發生錯誤，請稍後再試。', 'error');
});
