import { describe, expect, it } from 'vitest';

import {
  getBaseName,
  getDepth,
  getParentPath,
  getPathSegments,
  getPathTrail,
  hasPeriodOnlyPathSegment,
  isPeriodOnlyPathSegment,
  sanitizeName,
  sanitizePath,
} from '@/lib/path';

describe('path helpers', () => {
  it('removes characters that cannot be used in a single name', () => {
    expect(sanitizeName('  夏日:旅行/照片?  ')).toBe('夏日旅行照片');
    expect(sanitizeName('夏日\t旅行\u0000')).toBe('夏日旅行');
  });

  it('sanitizes every path segment without keeping empty segments', () => {
    expect(sanitizePath('  2026 / 夏日:旅行 / / 海邊?.jpg ')).toBe(
      '2026/夏日旅行/海邊.jpg',
    );
  });

  it('recognizes period-only segments without rejecting ordinary dots', () => {
    expect(isPeriodOnlyPathSegment('.')).toBe(true);
    expect(isPeriodOnlyPathSegment(' .. ')).toBe(true);
    expect(isPeriodOnlyPathSegment('photo.jpg')).toBe(false);
  });

  it('detects unsafe segments anywhere in a stored key', () => {
    expect(hasPeriodOnlyPathSegment('album/../photo.jpg')).toBe(true);
    expect(hasPeriodOnlyPathSegment('album/2026/photo.jpg')).toBe(false);
  });

  it('counts only non-empty path segments', () => {
    expect(getDepth('/2026//summer/')).toBe(2);
    expect(getDepth('')).toBe(0);
  });

  it('splits a stored key into its folder and name without rewriting empty segments', () => {
    expect([getParentPath('2026/summer/a.jpg'), getBaseName('2026/summer/a.jpg')]).toEqual(['2026/summer', 'a.jpg']);
    expect([getParentPath('a.jpg'), getBaseName('a.jpg')]).toEqual(['', 'a.jpg']);
    expect([getParentPath('trip/'), getBaseName('trip/')]).toEqual(['trip', '']);
    expect([getParentPath('a//b.jpg'), getBaseName('a//b.jpg')]).toEqual(['a/', 'b.jpg']);
  });

  it('builds breadcrumbs from the non-empty segments', () => {
    expect(getPathSegments('/2026//summer/')).toEqual(['2026', 'summer']);
    expect(getPathTrail('2026/summer')).toEqual([{ label: '2026', key: '2026' }, { label: 'summer', key: '2026/summer' }]);
    expect(getPathTrail('')).toEqual([]);
  });
});
