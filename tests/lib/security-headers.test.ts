// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

const names = ['Content-Security-Policy', 'Permissions-Policy', 'Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'X-Robots-Tag'];

afterEach(() => { vi.unstubAllEnvs(); });

// next.config.mjs 保護 SSR 與 API，public/_headers 保護靜態檔，兩份是手動同步的。
it('keeps public/_headers identical to the production headers in next.config.mjs', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.resetModules();
  const configPath = '../../next.config.mjs';
  const config = (await import(/* @vite-ignore */ configPath)).default as { headers(): Promise<HeaderRule[]> };
  const [rule] = await config.headers();
  expect(rule.source).toBe('/(.*)');
  const server = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));

  const [block] = readFileSync('public/_headers', 'utf8').split(/\r?\n\r?\n/);
  const [pattern, ...rows] = block.split(/\r?\n/);
  expect(pattern).toBe('/*');
  const assets = Object.fromEntries(rows.map(row => {
    const separator = row.indexOf(':');
    return [row.slice(0, separator).trim(), row.slice(separator + 1).trim()];
  }));

  expect(Object.keys(server).sort()).toEqual(names);
  expect(assets).toEqual(server);
  expect(server['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  expect(server['Content-Security-Policy']).not.toContain('unsafe-eval');
});
