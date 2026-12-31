import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMessage } from '@/components/media/hooks/useMessage';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('restarts the timer when the same message is shown again', () => {
  const { result } = renderHook(() => useMessage());
  act(() => result.current.pushMessage('已更新名稱', 'success'));
  act(() => { vi.advanceTimersByTime(4000); });
  act(() => result.current.pushMessage('已更新名稱', 'success'));
  act(() => { vi.advanceTimersByTime(4000); });
  expect(result.current.message?.text).toBe('已更新名稱');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(result.current.message).toBeNull();
});
