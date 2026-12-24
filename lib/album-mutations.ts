import { albumContext, withUsage } from './album-context';
import { pruneSessions } from './admin-session';
import { DurableObject } from 'cloudflare:workers';
import handler from 'vinext/server/fetch-handler';
import { purgeExpiredTrash } from './r2/trash';

/** One object per album coordinates writes across Worker isolates. */
export class AlbumMutations extends DurableObject<CloudflareEnv> {
  private pending: Promise<unknown> = Promise.resolve();

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    // A failed operation must release the next request as well.
    this.pending = result.catch(() => {});
    return result;
  }

  fetch(request: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const dispatch = async (): Promise<Response> => handler.fetch(request, this.env, this.ctx);
    const execute = () => withUsage(storage, dispatch);
    const read = () => albumContext.run({ storage, delta: 0 }, dispatch);
    if (new URL(request.url).pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') === '/api/media/usage') {
      return this.run(execute);
    }
    if (!isWriteRequest(request)) return read();
    // Every other write joins the queue synchronously, in arrival order.
    if (!mayBePasswordCheck(request)) return this.run(execute);
    return isPasswordCheck(request).then(skip => (skip ? read() : this.run(execute)));
  }

  cleanup(): Promise<number> {
    return this.run(async () => {
      await pruneSessions(this.ctx.storage);
      return withUsage(this.ctx.storage, () => purgeExpiredTrash());
    });
  }
}

function isWriteRequest(request: Request): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
}

// The admin password check writes nothing. Letting it skip the write queue keeps a slow upload
// from holding it past the client's 10 second timeout.
function mayBePasswordCheck(request: Request): boolean {
  if (request.method !== 'POST' || new URL(request.url).pathname.replace(/[/]$/, '') !== '/api/media') return false;
  const length = Number(request.headers.get('content-length'));
  return length > 0 && length <= 256;
}

async function isPasswordCheck(request: Request): Promise<boolean> {
  try {
    const body: unknown = await request.clone().json();
    return typeof body === 'object' && body !== null && (body as { action?: unknown }).action === 'validate';
  } catch {
    return false;
  }
}

export function needsMutationCoordinator(request: Request): boolean {
  if (isWriteRequest(request)) return true;
  // The router decodes the path and merges repeated slashes, so compare it the way it will be routed.
  let pathname = new URL(request.url).pathname;
  try { pathname = decodeURIComponent(pathname); } catch { /* The router answers 400 to a malformed path. */ }
  pathname = pathname.replace(/\/{2,}/g, '/');
  // Every API read except public browsing is authenticated. Keep auth state and the usage cache with writes.
  return pathname.startsWith('/api/') && !/^\/api\/media\/?$/.test(pathname);
}
