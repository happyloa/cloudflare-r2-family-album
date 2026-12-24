'use client';

import type { CSSProperties } from 'react';

/** 一組互斥的選項，滑塊移到選取的那一格。每一格等寬，所以標籤字數要接近。 */
export function Segmented<Key extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { key: Key; label: string }[];
  value: Key;
  onChange: (key: Key) => void;
}) {
  const active = Math.max(0, options.findIndex((option) => option.key === value));
  return (
    <div role="group" aria-label={label} className="segmented" style={{ '--segments': options.length, '--active': active } as CSSProperties}>
      <span className="segmented-thumb" aria-hidden />
      {options.map((option) => (
        <button key={option.key} type="button" aria-pressed={option.key === value} onClick={() => onChange(option.key)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
