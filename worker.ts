import handler from 'vinext/server/fetch-handler';
import { AlbumMutations, needsMutationCoordinator } from './lib/album-mutations';
export * from 'vinext/server/fetch-handler';
export { AlbumMutations };

/** Vinext 會重新包裝回應主體，Content-Length 因此不會送出。固定長度的串流讓瀏覽器仍知道下載進度。 */
function keepContentLength(response: Response): Response {
  const length = response.headers.get('content-length');
  if (!response.body || !length) return response;
  const { readable, writable } = new FixedLengthStream(Number(length));
  // 瀏覽器中途取消（捲過縮圖、跳轉影片）是正常情況，錯誤會經由 readable 傳給回應。
  response.body.pipeTo(writable).catch(() => {});
  return new Response(readable, response);
}

export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    const response = needsMutationCoordinator(request)
      ? await env.ALBUM_MUTATIONS.getByName('album').fetch(request)
      : await handler.fetch(request, env, ctx);
    return keepContentLength(response);
  },
  async scheduled(_controller: ScheduledController, env: CloudflareEnv) {
    const deleted = await env.ALBUM_MUTATIONS.getByName('album').cleanup();
    console.log(JSON.stringify({ event: 'trash_cleanup', deleted }));
  },
};
