import { validSession } from './admin-session';
import { NextResponse } from "next/server";
import { timingSafeEqual as compareBuffers } from 'node:crypto';

// ── 設定常數 ──

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 分鐘
const RATE_LIMIT_KEY_PREFIX = "admin-failure";

const DEFAULT_MAX_FAILURES = 5;
const processEnv = typeof process !== "undefined" ? process.env : undefined;

function readPositiveInt(name: string, fallback: number) {
  const raw = processEnv?.[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return fallback;
  return parsed;
}

const MAX_FAILURES = readPositiveInt(
  "ADMIN_RATE_LIMIT_MAX_FAILURES",
  DEFAULT_MAX_FAILURES,
);

// ── 記憶體速率限制 ──

type MemoryEntry = { count: number; expiresAt: number };
const store = new Map<string, MemoryEntry>();
const MAX_TRACKED_IPS = 4096;
let lastCleanupAt = 0;

function getCount(key: string): number {
  const entry = store.get(key);
  if (!entry) return 0;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return 0;
  }
  return entry.count;
}

function pruneExpired(now: number) {
  for (const [storedKey, entry] of store) if (now >= entry.expiresAt) store.delete(storedKey);
  lastCleanupAt = now;
}

// 追蹤表已滿時新來源的失敗次數記不下來，必須在比對密碼前拒絕，否則等於不限次數猜測。
function isTrackingFull(key: string): boolean {
  if (store.has(key) || store.size < MAX_TRACKED_IPS) return false;
  pruneExpired(Date.now());
  return store.size >= MAX_TRACKED_IPS;
}

function increment(key: string): number {
  const now = Date.now();
  if (now - lastCleanupAt > 30000 || store.size >= MAX_TRACKED_IPS) pruneExpired(now);
  const entry = store.get(key);
  if (!entry || now > entry.expiresAt) {
    if (store.size >= MAX_TRACKED_IPS) return MAX_FAILURES;
    store.set(key, {
      count: 1,
      expiresAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return 1;
  }
  const next = entry.count + 1;
  store.set(key, { count: next, expiresAt: entry.expiresAt });
  return next;
}

// ── 常數時間字串比對 ──

// 使用 runtime 提供的常數時間比較，不依第一個不匹配字元提早返回。
function timingSafeEqual(a: string, b: string): boolean {
  const bufA = new TextEncoder().encode(a);
  const bufB = new TextEncoder().encode(b);
  return bufA.byteLength === bufB.byteLength
    ? compareBuffers(bufA, bufB)
    : !compareBuffers(bufA, bufA);
}

// ── 取得客戶端 IP ──

// 一條家用或行動線路通常拿到整個 IPv6 /64，可以任意換位址，所以用前四組當成同一個來源。
function rateLimitSource(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(":") : [];
    while (groups.length + tailGroups.length < 8) groups.push("0");
    groups.push(...tailGroups);
  }
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return rateLimitSource(cfIp);
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? "unknown";
  return "unknown";
}

// ── 主要匯出 ──

/**
 * 執行管理員認證流程（來源與 session 檢查 → 速率限制 → 密碼驗證）
 * 回傳 NextResponse 表示認證失敗，null 表示通過
 */
export async function requireAdmin(
  request: Request,
  preview = false,
): Promise<NextResponse | null> {
  const ip = getClientIp(request);
  const key = `${RATE_LIMIT_KEY_PREFIX}:${ip}`;
  const retryMinutes = Math.ceil(RATE_LIMIT_WINDOW_MS / 60000);

  const adminToken = process.env.ADMIN_ACCESS_TOKEN;
  if (!adminToken) {
    console.error("Missing ADMIN_ACCESS_TOKEN");
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 },
    );
  }

  const providedToken = request.headers.get("x-admin-token");
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if ((origin && origin !== new URL(request.url).origin) || (site && !['same-origin', 'none'].includes(site))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const cookiePreview = preview && request.method === 'GET' && site === 'same-origin' && !providedToken;
  if (cookiePreview || providedToken?.startsWith('session.')) {
    if (await validSession(request, providedToken ?? '', adminToken)) return null;
    // 密碼也可能以 session. 開頭，仍須經過密碼比對及失敗次數限制。
    if (cookiePreview || !adminToken.startsWith('session.')) {
      return NextResponse.json({ error: 'Session expired' }, { status: 401 });
    }
  }

  // 速率限制只管猜密碼。放在 session 驗證之後，同一網路有人打錯密碼時，已登入的家人仍能繼續操作。
  if (getCount(key) >= MAX_FAILURES || isTrackingFull(key)) {
    return NextResponse.json(
      {
        error: `因密碼輸入不正確，請於 ${retryMinutes} 分鐘後再試。`,
        retryAfterMinutes: retryMinutes,
      },
      { status: 429 },
    );
  }

  // 密碼驗證
  if (!providedToken || !timingSafeEqual(providedToken, adminToken)) {
    const failures = increment(key);
    if (failures >= MAX_FAILURES) {
      return NextResponse.json(
        {
          error: `因密碼輸入不正確，請於 ${retryMinutes} 分鐘後再試。`,
          retryAfterMinutes: retryMinutes,
        },
        { status: 429 },
      );
    }
    const remainingAttempts = Math.max(MAX_FAILURES - failures, 0);
    return NextResponse.json(
      { error: "Unauthorized", remainingAttempts },
      { status: 401 },
    );
  }

  // 驗證成功，重設計數
  store.delete(key);
  return null;
}
