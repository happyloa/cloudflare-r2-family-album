import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePresence } from '@/components/media/hooks/usePresence';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const setup = (initial: string | null) => renderHook(({ value }) => usePresence(value, 200), { initialProps: { value: initial } });

it('keeps the last value until the exit animation ends', () => {
  const { result, rerender } = setup('a');
  rerender({ value: null });
  expect(result.current).toMatchObject({ shown: 'a', closing: true });
  act(() => { vi.advanceTimersByTime(200); });
  expect(result.current).toMatchObject({ shown: null, closing: false });
});

it('starts a new round when the same value reopens during the exit animation', () => {
  const { result, rerender } = setup('a');
  const { round } = result.current;
  rerender({ value: null });
  rerender({ value: 'a' });
  expect(result.current).toEqual({ shown: 'a', closing: false, round: round + 1 });
  // 前一次的計時器不能把重新開啟的內容關掉。
  act(() => { vi.advanceTimersByTime(500); });
  expect(result.current.shown).toBe('a');
});

it('stays in the same round while the content changes', () => {
  const { result, rerender } = setup('a');
  const { round } = result.current;
  rerender({ value: 'b' });
  expect(result.current).toEqual({ shown: 'b', closing: false, round });
});
