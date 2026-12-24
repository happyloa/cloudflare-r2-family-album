import { afterEach, expect, it, vi } from 'vitest';
import { fetchUploadLimits, needsLocationWarning, prepareUploadFiles, uploadFiles } from '@/lib/upload/client';
import { isAllowedMediaMime, UPLOAD_INPUT_ACCEPT } from '@/lib/upload/constants';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function captureUpload(status = 201) {
  let body!: FormData;
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {};
    status = status;
    responseText = '{"media":[],"failures":[]}';
    onload?: () => void;
    open() {} setRequestHeader() {}
    send(value: FormData) { body = value; this.onload?.(); }
  });
  return () => body.getAll('files')[0] as File;
}

it('preserves animated formats instead of converting their first frame into a still image', async () => {
  const sentFile = captureUpload();
  const decode = vi.fn(); vi.stubGlobal('createImageBitmap', decode);
  const file = new File(['GIF89a-animated-test'], 'animation.gif', { type: 'image/gif' });
  await uploadFiles({ files: await prepareUploadFiles([file]), path: '' });
  expect(decode).not.toHaveBeenCalled();
  expect(sentFile().type).toBe('image/gif'); expect(sentFile().size).toBe(file.size);
});

it('asks a browser without WebP output only once, then encodes every image as JPEG', async () => {
  vi.resetModules();
  const client = await import('@/lib/upload/client');
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 1000, height: 500, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as never);
  const requested: string[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => {
    requested.push(type!);
    done(new Blob(['x'], { type: type === 'image/webp' ? 'image/png' : type }));
  });
  const png = (name: string) => new File([new Uint8Array(40 * 1024)], name, { type: 'image/png' });
  const files = await client.prepareUploadFiles([png('a.png'), png('b.png'), new File(['x'], 'c.jpg', { type: 'image/jpeg' })]);
  expect(requested).toEqual(['image/webp', 'image/jpeg', 'image/jpeg', 'image/jpeg']);
  expect(files.map(file => [file.name, file.type])).toEqual([['a.png', 'image/png'], ['b.png', 'image/png'], ['c.jpg', 'image/jpeg']]);
  expect(client.uploadBytes(files[0])).toBe(40 * 1024 + 1);
});

it('explains an expired session when the upload limits are refused', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 }))); const onUnauthorized = vi.fn();
  await expect(fetchUploadLimits('session.old', onUnauthorized)).rejects.toThrow('管理模式已逾時');
  expect(onUnauthorized).toHaveBeenCalledOnce();
});

it('leaves HEIC out of the file picker so iOS converts it, while still accepting dropped HEIC files', () => {
  expect(UPLOAD_INPUT_ACCEPT).not.toMatch(/hei[cf]/);
  expect(UPLOAD_INPUT_ACCEPT).toContain('image/jpeg');
  expect(isAllowedMediaMime('image/heic')).toBe(true);
});

it('invalidates management mode when the upload endpoint rejects the current password', async () => {
  captureUpload(401); const onUnauthorized = vi.fn();
  const response = await uploadFiles({ files: [new File(['test'], 'photo.png', { type: 'image/png' })], path: '', onUnauthorized });
  expect(response.ok).toBe(false); expect(onUnauthorized).toHaveBeenCalledOnce();
});

it('releases decoded JPEG memory when compression cannot obtain a canvas context', async () => {
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 1920, height: 1080, close }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
  await expect(prepareUploadFiles([file])).rejects.toThrow('「photo.jpg」無法移除');
  expect(close).toHaveBeenCalledOnce();
});

it('falls back to JPEG when the browser cannot encode WebP and returns PNG instead', async () => {
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
    callback(type === 'image/jpeg' ? new Blob(['small'], { type: 'image/jpeg' }) : new Blob(['png'], { type: 'image/png' }));
  });
  const [prepared] = await prepareUploadFiles([new File(['a large original jpeg'], 'photo.jpg', { type: 'image/jpeg' })]);
  expect(prepared.type).toBe('image/jpeg');
  expect(prepared.name).toBe('photo.jpg');
  expect(await prepared.text()).toBe('small');
});

it('reports the files the server rejected during validation', async () => {
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {}; status = 400; onload?: () => void;
    responseText = '{"error":"無效的檔案","details":[{"name":"a.png","reason":"檔案內容與格式不符"}]}';
    open() {} setRequestHeader() {}
    send() { this.onload?.(); }
  });
  const response = await uploadFiles({ files: [new File(['x'], 'a.png', { type: 'image/png' })], path: '' });
  expect(response.details).toEqual([{ name: 'a.png', error: '檔案內容與格式不符' }]);
});

it('warns before sharing location-bearing originals without flagging regenerated JPEGs', async () => {
  const media = (type: string, contents = '') => new File([contents], 'photo', { type });
  expect(await needsLocationWarning([media('image/png', 'eXIf')])).toBe(true);
  expect(await needsLocationWarning([media('image/heic')])).toBe(true);
  expect(await needsLocationWarning([media('video/mp4')])).toBe(true);
  expect(await needsLocationWarning([media('image/jpeg', 'Exif'), media('image/png')])).toBe(false);
});
