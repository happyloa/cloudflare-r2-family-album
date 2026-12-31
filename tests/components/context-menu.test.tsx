import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContextMenu } from '@/components/media/ContextMenu';
import { Dialog } from '@/components/media/Dialog';

afterEach(cleanup);
it('keeps a newly opened menu for an already queued document scroll event', () => {
  const onClose = vi.fn();
  render(<ContextMenu open x={100} y={100} items={[{ label: '移動', onSelect: vi.fn() }]} onClose={onClose} />);
  fireEvent.scroll(document);
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.resize(window);
  expect(onClose).toHaveBeenCalledOnce();
});

it('moves between items with the keyboard and closes on Tab, Escape or a press outside', async () => {
  const onClose = vi.fn();
  const items = ['開啟', '移動', '刪除'].map(label => ({ label, onSelect: vi.fn() }));
  render(<ContextMenu open x={100} y={100} items={items} onClose={onClose} />);
  const focused = () => document.activeElement?.textContent;
  await waitFor(() => expect(focused()).toBe('開啟'));
  for (const [key, label] of [['ArrowDown', '移動'], ['End', '刪除'], ['ArrowDown', '開啟'], ['ArrowUp', '刪除'], ['Home', '開啟']]) {
    fireEvent.keyDown(document.activeElement!, { key });
    expect(focused()).toBe(label);
  }
  fireEvent.pointerDown(screen.getByText('移動'));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  fireEvent.pointerDown(document.body);
  expect(onClose).toHaveBeenCalledTimes(3);
});

it('leaves the keyboard to a dialog that opens on top of the menu', async () => {
  const onClose = vi.fn();
  const onCloseDialog = vi.fn();
  const menu = <ContextMenu open x={100} y={100} items={[{ label: '移動', onSelect: vi.fn() }]} onClose={onClose} />;
  const { rerender } = render(menu);
  await waitFor(() => expect(document.activeElement?.textContent).toBe('移動'));
  rerender(<>{menu}<Dialog labelledBy="title" onClose={onCloseDialog}><h2 id="title">確認</h2><button type="button">取消</button></Dialog></>);
  const cancel = screen.getByRole('button', { name: '取消' });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  fireEvent.keyDown(cancel, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(cancel);
  fireEvent.pointerDown(cancel);
  fireEvent.keyDown(cancel, { key: 'Escape' });
  expect(onCloseDialog).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});
