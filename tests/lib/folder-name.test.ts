import { expect, it } from 'vitest';
import { formatFolderDate, parseFolderName } from '@/lib/folder-name';

it.each([
  ['2026-03-06京都賞櫻10天', '京都賞櫻10天', '2026-03-06'],
  ['2026.3.6 京都', '京都', '2026-03-06'],
  ['20260306_京都', '京都', '2026-03-06'],
  ['2026-01-04環湖騎🚴', '環湖騎🚴', '2026-01-04'],
])('splits %s into a title and a date', (name, title, date) => {
  expect(parseFolderName(name)).toEqual({ title, date });
});

it.each(['家中日常', '2025旅行', '2026-03-06', '2026-02-30不存在的日期', '2026-13-01月份錯誤', '2026-03-06~03-10京都', '2026-03-16~18京都', '20260316-18京都', '2026-03-06_', '202603061'])(
  'keeps %s exactly as it was named', name => {
    expect(parseFolderName(name)).toEqual({ title: name, date: null });
  });

it('formats the date with or without its year', () => {
  expect(formatFolderDate('2026-03-06')).toBe('2026年3月6日');
  expect(formatFolderDate('2026-03-06', { year: false })).toBe('3月6日');
});
