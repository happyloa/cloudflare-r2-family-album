import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MovePickerModal } from '@/components/media/MovePickerModal';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const page = (names: string[], nextCursor: string | null = null) => Response.json({
  prefix: '', files: [], folders: names.map(name => ({ key: name, name })), nextCursor,
});
const modal = (open = true) => (
  <MovePickerModal open={open} items={[{ key: '2024/a.jpg', isFolder: false }]} startPrefix="2024" maxDepth={2} onCancel={() => {}} onConfirm={() => {}} />
);
const query = (call: unknown[]) => new URL(String(call[0]), 'http://album.test').searchParams;

it('loads every page of destinations without asking', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(page([], 'page-2')).mockResolvedValueOnce(page(['旅行'])));
  render(modal());
  expect(await screen.findByRole('button', { name: '旅行，進入資料夾' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '載入更多' })).toBeNull();
});

it('starts a newly opened folder from its first page while an earlier folder is still loading', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(page(['第一頁'], 'page-2'))
    .mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockResolvedValueOnce(page(['2021']));
  vi.stubGlobal('fetch', fetchMock);
  render(modal());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '全部相簿' })); });
  expect(await screen.findByRole('button', { name: '2021，進入資料夾' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(query(fetchMock.mock.calls[2]).get('prefix')).toBe('');
  expect(query(fetchMock.mock.calls[2]).has('cursor')).toBe(false);
  expect(screen.queryByRole('button', { name: '第一頁，進入資料夾' })).toBeNull();
});

it('only accepts a destination that would move something', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => page([])));
  render(modal());
  const move = screen.getByRole('button', { name: '移動到這裡' }) as HTMLButtonElement;
  expect(await screen.findByText(/項目已經在這個資料夾/)).toBeTruthy();
  await screen.findByText('此資料夾沒有子資料夾');
  expect(move.disabled).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '全部相簿' })); });
  await waitFor(() => expect(move.disabled).toBe(false));
  expect(screen.queryByText(/項目已經在這個資料夾/)).toBeNull();
});

it('does not reuse the cursor of an interrupted listing when it is opened again', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(page([], 'page-2'))
    .mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockResolvedValueOnce(page(['旅行']));
  vi.stubGlobal('fetch', fetchMock);
  const { rerender } = render(modal());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  rerender(modal(false));
  rerender(modal());
  expect(await screen.findByRole('button', { name: '旅行，進入資料夾' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(query(fetchMock.mock.calls[2]).has('cursor')).toBe(false);
});
