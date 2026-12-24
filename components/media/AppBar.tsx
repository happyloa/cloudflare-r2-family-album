'use client';

import { type RefObject, useEffect, useState } from 'react';

import { ChevronLeftIcon, ChevronRightIcon, LockIcon, RefreshIcon } from './icons';

type Crumb = { label: string; key: string };

/** 大標題捲到頂部列底下時回傳 true。 */
function useScrolledPast(target: RefObject<HTMLElement | null>) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      // 裝置忙碌時，捲過與捲回會一次送來，以最新的一筆為準。
      const entry = entries[entries.length - 1];
      setPast(!entry.isIntersecting && entry.boundingClientRect.top < 56);
    }, { rootMargin: '-56px 0px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return past;
}

/** 只要離開最頂端就回傳 true，用來替頂部列鋪底色。 */
function useRaised() {
  const [raised, setRaised] = useState(false);
  useEffect(() => {
    const update = () => setRaised(window.scrollY > 4);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return raised;
}

function SessionChip({ expiresAt }: { expiresAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const minutes = Math.max(1, Math.ceil((expiresAt - now) / 60_000));
  const ending = minutes <= 2;
  return (
    <span className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap tabular-nums ${ending ? 'bg-amber-300/15 text-amber-200' : 'bg-primary-300/12 text-primary-200'}`} title="登入固定 15 分鐘後到期">
      <span className={`size-1.5 rounded-full ${ending ? 'bg-amber-300' : 'bg-primary-300'}`} aria-hidden />
      <span className="max-sm:sr-only">管理中</span>剩 {minutes} 分
    </span>
  );
}

/**
 * AppBar: 黏在頂部的窄列。平常只有返回與少數動作，大標題捲走後才補上目前位置。
 */
export function AppBar({ title, crumbs, titleRef, isAdmin, sessionExpiresAt, refreshing, onNavigate, onRefresh, onEnableAdmin }: {
  /** 目前所在的名稱；根目錄是相簿名稱。 */
  title: string;
  /** 上層路徑，由根目錄到上一層；根目錄時為空。 */
  crumbs: Crumb[];
  titleRef: RefObject<HTMLElement | null>;
  isAdmin: boolean;
  sessionExpiresAt: number;
  refreshing: boolean;
  onNavigate: (key: string) => void;
  onRefresh: () => void;
  onEnableAdmin: () => void;
}) {
  const [ready, setReady] = useState(false);
  const scrolled = useScrolledPast(titleRef);
  const raised = useRaised();
  const parent = crumbs.at(-1);

  // SSR 先停用管理入口，等事件處理器接上後才允許點擊。
  useEffect(() => setReady(true), []);

  return (
    <header className="app-bar" data-raised={raised || undefined} data-scrolled={scrolled || undefined}>
      <div className="page flex h-(--bar-height) items-center gap-1">
        {parent ? (
          <nav aria-label="路徑導覽" className="flex min-w-0 flex-1 items-center">
            <button type="button" onClick={() => onNavigate(parent.key)} aria-label={`返回上一層：${parent.label}`} title="返回上一層" className="icon-btn -ml-2.5 w-auto min-w-11 gap-0.5 px-2 text-sm font-medium sm:min-w-10">
              <ChevronLeftIcon />
              <span className={`max-w-[40vw] truncate pr-1 sm:hidden ${scrolled ? 'hidden' : ''}`}>{parent.label}</span>
            </button>
            <ol className="hidden min-w-0 items-center text-sm text-surface-400 sm:flex">
              {crumbs.map((crumb, index) => (
                <li key={crumb.key} className="flex min-w-0 items-center">
                  <button type="button" onClick={() => onNavigate(crumb.key)} className="max-w-56 truncate rounded-md px-1.5 py-1.5 transition-colors hover:text-surface-50 pointer-coarse:min-h-11">{crumb.label}</button>
                  <ChevronRightIcon className={`size-3.5 shrink-0 text-surface-500 transition-opacity ${scrolled || index < crumbs.length - 1 ? '' : 'opacity-0'}`} />
                </li>
              ))}
            </ol>
            <span className="bar-title min-w-0 truncate px-1 text-sm font-medium text-surface-50 sm:px-1.5" aria-hidden>{title}</span>
          </nav>
        ) : (
          <span className="bar-title min-w-0 flex-1 truncate text-[15px] font-medium tracking-[0.04em] text-surface-50" aria-hidden>{title}</span>
        )}

        {isAdmin ? <SessionChip expiresAt={sessionExpiresAt} /> : (
          <button
            type="button"
            disabled={!ready}
            onClick={onEnableAdmin}
            aria-label="啟用管理模式"
            title="啟用管理模式"
            className="icon-btn w-auto gap-1.5 px-2.5 text-[13px] font-medium"
          >
            <LockIcon className="size-4" />管理
          </button>
        )}
        <button type="button" onClick={onRefresh} disabled={!ready || refreshing} aria-label="重新整理" title="重新整理" className="icon-btn -mr-2.5">
          <RefreshIcon className={`size-[1.125rem] ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </header>
  );
}
