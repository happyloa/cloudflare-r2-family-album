// API route 共用的請求讀取與錯誤回應
import { NextResponse } from "next/server";

import { R2ActionError } from "@/lib/r2/core";
import { createLimitedRequest } from "@/lib/upload/body-limit";

const MAX_JSON_BODY_BYTES = 256 * 1024;
const MAX_CURSOR_LENGTH = 2048;

export const NO_STORE = { "Cache-Control": "no-store" };

/** 管理用的 JSON 回應，不讓瀏覽器或中間的快取留副本。 */
export const noStoreJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** 讀取有大小上限的 JSON 物件。格式不對、不是物件或超過上限時回 null。 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await createLimitedRequest(request, MAX_JSON_BODY_BYTES).request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 前端帶進來的分頁游標是否可以交給 R2。 */
export const isValidCursor = (cursor: string) => cursor.length <= MAX_CURSOR_LENGTH && !/[\u0000-\u001f]/.test(cursor);

/** R2ActionError 是預期中的拒絕，照原本的狀態與訊息回應；其他錯誤記錄後回 500 與固定訊息。details 會併入回應內容。 */
export function errorResponse(
  error: unknown,
  logLabel: string,
  fallback: string,
  { headers, details }: { headers?: HeadersInit; details?: Record<string, unknown> } = {},
) {
  if (error instanceof R2ActionError) {
    return NextResponse.json({ error: error.message, ...details }, { status: error.status, headers });
  }
  console.error(logLabel, error);
  return NextResponse.json({ error: fallback, ...details }, { status: 500, headers });
}
