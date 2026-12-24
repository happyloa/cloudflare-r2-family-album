import { expect, it } from 'vitest';
import { getMediaName, isGeneratedName } from '@/lib/media-name';

it('displays original names for both legacy and new uploads while preserving ordinary filenames', () => {
  expect(getMediaName('trip/1791115824360-photo.jpg')).toBe('photo.jpg');
  expect(getMediaName('trip/1791115824360-12345678-abcd-4abc-9abc-123456789abc-photo.jpg')).toBe('photo.jpg');
  expect(getMediaName('trip/20261004-photo.jpg')).toBe('20261004-photo.jpg');
});

it('recognises camera and messenger names, and keeps the ones people chose', () => {
  for (const name of ['IMG_4021.jpg', 'DSC00123.JPG', 'PXL_20240501_101112345.jpg', '170153.webp', 'LINE_ALBUM_20240501_1.jpg', 'Screenshot 2024-05-01.png', '12345678-abcd-4abc-9abc-123456789abc.jpg']) {
    expect(isGeneratedName(name), name).toBe(true);
  }
  for (const name of ['全家福.jpg', '奶奶生日 2024.jpg', 'birthday.jpg', 'IMG_4021 阿公.jpg']) {
    expect(isGeneratedName(name), name).toBe(false);
  }
});
