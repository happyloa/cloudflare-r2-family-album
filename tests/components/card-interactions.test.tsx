import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCardInteractions } from '@/components/media/hooks/useCardInteractions';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const target = { key: 'trip', isFolder: true };
function setup(options: { isAdmin?: boolean; selectionMode?: boolean } = {}) {
  const props = { isAdmin: true, selectionMode: false, ...options, onItemClick: vi.fn(), onToggleSelect: vi.fn(), onContextMenu: vi.fn() };
  const onOpen = vi.fn();
  function Card() {
    const { card, button } = useCardInteractions(props)(target, onOpen);
    return <article {...card}><button {...button}>trip</button></article>;
  }
  render(<Card />);
  return { props, onOpen, button: screen.getByRole('button') };
}

it('opens on a plain click and hands over the button that was used', () => {
  const { props, onOpen, button } = setup();
  fireEvent.click(button);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(button);
  expect(props.onToggleSelect).not.toHaveBeenCalled();
});

it('selects instead of opening with a modifier key or while selecting', () => {
  const { props, onOpen, button } = setup({ selectionMode: true });
  fireEvent.click(button, { shiftKey: true });
  fireEvent.keyDown(button, { key: 'Enter', ctrlKey: true });
  expect(props.onItemClick.mock.calls).toEqual([
    ['d::trip', { shiftKey: true, ctrlKey: false, metaKey: false }],
    ['d::trip', { shiftKey: false, ctrlKey: true, metaKey: false }],
  ]);
  fireEvent.click(button);
  expect(props.onToggleSelect).toHaveBeenCalledExactlyOnceWith('d::trip');
  expect(onOpen).not.toHaveBeenCalled();
});

it('selects on a long press without also opening the item', () => {
  vi.useFakeTimers();
  const { props, onOpen, button } = setup();
  fireEvent.touchStart(button);
  vi.advanceTimersByTime(500);
  fireEvent.touchEnd(button);
  fireEvent.click(button);
  expect(props.onToggleSelect).toHaveBeenCalledExactlyOnceWith('d::trip');
  expect(onOpen).not.toHaveBeenCalled();
});

it('gives visitors only the open action', () => {
  vi.useFakeTimers();
  const { props, onOpen, button } = setup({ isAdmin: false });
  fireEvent.touchStart(button);
  vi.advanceTimersByTime(500);
  fireEvent.contextMenu(button);
  fireEvent.click(button, { ctrlKey: true });
  expect(onOpen).toHaveBeenCalledOnce();
  for (const action of [props.onItemClick, props.onToggleSelect, props.onContextMenu]) expect(action).not.toHaveBeenCalled();
});
