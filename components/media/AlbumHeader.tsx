'use client';

import type { ReactNode, Ref } from 'react';

import { formatFolderDate } from '@/lib/folder-name';

/** 「10日」這類天數不要在中間斷行。 */
function TitleText({ text }: { text: string }) {
  const tail = /[\d一二三四五六七八九十]{1,4}\s?[天日]$/.exec(text);
  if (!tail || tail.index === 0) return text;
  return <>{text.slice(0, tail.index)}<span className="whitespace-nowrap">{tail[0]}</span></>;
}

/** 相簿的大標題與一行摘要。進場不做動畫：字型載入後會換字，動畫中換字反而明顯。 */
export function AlbumHeader({ title, date, isRoot, ref, children }: {
  title: string;
  date: string | null;
  isRoot: boolean;
  ref?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="pt-1 pb-5 sm:pt-4 sm:pb-7">
      <h1
        ref={ref}
        tabIndex={-1}
        className={`outline-none font-medium text-balance break-words text-surface-50 ${isRoot
          ? 'text-[2.125rem] leading-[2.75rem] tracking-[0.04em] sm:text-[3.25rem] sm:leading-[4.125rem]'
          : 'text-[1.625rem] leading-9 tracking-[0.02em] sm:text-[2.5rem] sm:leading-[3.375rem]'}`}
      >
        <TitleText text={title} />
      </h1>
      <p className="mt-1 flex min-h-6 flex-wrap items-center gap-x-2.5 text-sm leading-6 text-surface-300 tabular-nums sm:mt-1.5">
        {date ? <span>{formatFolderDate(date)}</span> : null}
        {children}
      </p>
    </div>
  );
}

/** 頁首的淡淡光暈，顏色取自這本相簿最新的一張照片。 */
export function Ambient({ image }: { image: string | null }) {
  return (
    <div className="ambient" aria-hidden>
      {image ? <div key={image} style={{ backgroundImage: `url(${image})` }} /> : null}
    </div>
  );
}
