import { AsyncLocalStorage } from 'node:async_hooks';

type Snapshot = { totalBytes: number; checkedAt: number };
type AlbumContext = {
  storage: DurableObjectStorage;
  snapshot?: Snapshot;
  dirty?: Promise<void>;
  delta: number;
  uncertain?: boolean;
};

export const albumContext = new AsyncLocalStorage<AlbumContext>();
const USAGE = 'usage:v1';

// 只有寫入和容量查詢排隊。寫入前先移除舊值，若中途重啟，下次會重新計算。
export async function withUsage<T>(storage: DurableObjectStorage, operation: () => Promise<T>) {
  const context: AlbumContext = { storage, delta: 0, snapshot: await storage.get<Snapshot>(USAGE) };
  const result = await albumContext.run(context, operation);
  const { snapshot, dirty, delta, uncertain } = context;
  if (dirty && snapshot && !uncertain && snapshot.totalBytes + delta >= 0 &&
      (!(result instanceof Response) || result.ok)) {
    await storage.put(USAGE, { ...snapshot, totalBytes: snapshot.totalBytes + delta });
  }
  return result;
}

export async function beforeWrite() {
  const context = albumContext.getStore();
  if (context?.snapshot) {
    context.dirty ??= context.storage.delete(USAGE).then(() => {});
    await context.dirty;
  }
}

export function recordBytes(bytes?: number) {
  const context = albumContext.getStore();
  if (!context) return;
  if (bytes === undefined) context.uncertain = true;
  else context.delta += bytes;
}

export async function persistentUsage(force: boolean, scan: () => Promise<{ totalBytes: number }>) {
  const context = albumContext.getStore();
  if (!context) return scan();
  const cached = context.snapshot;
  if (!force && cached && Date.now() - cached.checkedAt < 24 * 3600_000) {
    return { totalBytes: cached.totalBytes };
  }
  const result = await scan();
  await context.storage.put(USAGE, { ...result, checkedAt: Date.now() });
  return result;
}
