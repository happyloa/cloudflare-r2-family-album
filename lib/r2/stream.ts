import { hasPeriodOnlyPathSegment } from '../path';
import { isReservedPath, parseTrashKey } from '../trash-policy';
import { isAllowedMediaMime } from '../upload/constants';
import { getBucket, thumbnailKey } from './core';

export async function streamMedia(request: Request, key: string, trash = false) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Accept-Ranges': 'bytes',
  });
  const fail = (status: number) => new Response(null, { status, headers });
  if (!key || key.endsWith('/') || hasPeriodOnlyPathSegment(key) || new TextEncoder().encode(key).length > 1024) return fail(400);
  if (trash) {
    const record = parseTrashKey(key);
    if (!record || record.expiresAt <= Date.now()) return fail(404);
  } else if (isReservedPath(key)) return fail(404);

  const bucket = getBucket();
  const thumb = new URL(request.url).searchParams.get('thumb') === '1';
  if (thumb) {
    const original = await bucket.head(key);
    const ref = thumbnailKey(original?.customMetadata);
    if (!ref) return fail(404);
    key = ref;
  }
  const range = request.headers.get('range');
  let object: R2ObjectBody | null;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const meta = await bucket.head(key);
    if (!meta) return fail(404);
    const size = meta.size;
    headers.set('Content-Range', 'bytes */' + size);
    if (!match || (!match[1] && !match[2])) return fail(416);
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (start > end) return fail(416);
    const result = await bucket.get(key, {
      onlyIf: { etagMatches: meta.etag }, range: { offset: start, length: end - start + 1 },
    });
    if (!result || !('body' in result)) return fail(404);
    object = result;
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    headers.set('Content-Length', String(end - start + 1));
  } else {
    object = await bucket.get(key);
    if (!object) return fail(404);
    headers.set('Content-Length', String(object.size));
  }
  const type = object.httpMetadata?.contentType?.split(';')[0].trim();
  headers.set('Content-Type', isAllowedMediaMime(type) ? type : 'application/octet-stream');
  return new Response(object.body, { headers, status: range ? 206 : 200 });
}
