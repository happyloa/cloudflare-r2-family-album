import { act, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { AppBar } from '@/components/media/AppBar';

afterEach(() => vi.unstubAllGlobals());

it('uses the newest position when a busy device reports several at once', () => {
  let report: (entries: { isIntersecting: boolean; top: number }[]) => void = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      report = entries => callback(
        entries.map(({ isIntersecting, top }) => ({ isIntersecting, boundingClientRect: { top } }) as IntersectionObserverEntry),
        this as unknown as IntersectionObserver,
      );
    }
    observe() {}
    disconnect() {}
  });
  const titleRef = createRef<HTMLHeadingElement>();
  render(<>
    <AppBar title="2024回憶" crumbs={[{ label: '全部相簿', key: '' }]} titleRef={titleRef} isAdmin={false} sessionExpiresAt={0}
      refreshing={false} onNavigate={() => {}} onRefresh={() => {}} onEnableAdmin={() => {}} />
    <h1 ref={titleRef}>2024回憶</h1>
  </>);
  const bar = screen.getByRole('banner');
  const past = { isIntersecting: false, top: -634 };
  const atTop = { isIntersecting: true, top: 60 };

  act(() => report([past]));
  expect(bar.hasAttribute('data-scrolled')).toBe(true);
  act(() => report([past, atTop]));
  expect(bar.hasAttribute('data-scrolled')).toBe(false);
  act(() => report([atTop, past]));
  expect(bar.hasAttribute('data-scrolled')).toBe(true);
});
