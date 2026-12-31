import { streamMedia } from '@/lib/r2/stream';
import { startSession, endSession } from '@/lib/admin-session';
import { NextRequest, NextResponse } from "next/server";

import {
  MAX_FILE_NAME_LENGTH,
  MAX_FOLDER_DEPTH,
  MAX_FOLDER_NAME_LENGTH,
  MAX_MOVE_ITEMS_PER_REQUEST,
  MAX_TRASH_ITEMS_PER_REQUEST,
} from "@/lib/constants";
import { errorResponse, isValidCursor, readJsonObject } from "@/lib/api";
import { requireAdmin } from "@/lib/ensure-admin";
import { getDepth, hasPeriodOnlyPathSegment, isPeriodOnlyPathSegment, sanitizeName } from "@/lib/path";
import {
  batchDelete,
  batchMove,
  createFolder,
  listMedia,
  moveFile,
  moveFolder,
  renameFile,
  renameFolder,
} from "@/lib/r2";

type BatchItem = { key: string; isFolder: boolean };

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });
const invalidRequestBody = () => badRequest("請求內容格式錯誤");

function parseOptionalString(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : null;
}

function parseOptionalBoolean(value: unknown): boolean | null {
  if (value === undefined || value === null) return false;
  return typeof value === "boolean" ? value : null;
}

// 解析並驗證批次操作的項目陣列
function parseBatchItems(value: unknown, maxItems: number): BatchItem[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxItems) return null;
  const items: BatchItem[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null;
    const key = (raw as { key?: unknown }).key;
    if (typeof key !== "string" || !key || key.length > 1024 || hasPeriodOnlyPathSegment(key)) return null;
    const isFolder = (raw as { isFolder?: unknown }).isFolder;
    if (isFolder !== undefined && typeof isFolder !== "boolean") return null;
    items.push({ key, isFolder: Boolean(isFolder) });
  }
  return items;
}

// 驗證建立資料夾請求
function validateCreateFolder(prefix: string, name: string) {
  if (!sanitizeName(name) || isPeriodOnlyPathSegment(sanitizeName(name))) return "請輸入有效的資料夾名稱";
  if (hasPeriodOnlyPathSegment(prefix)) return "資料夾路徑無效";

  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    return `資料夾名稱最多 ${MAX_FOLDER_NAME_LENGTH} 個字`;
  }

  if (getDepth(prefix) + 1 > MAX_FOLDER_DEPTH) {
    return "資料夾層數最多兩層，無法在此建立新資料夾";
  }

  return null;
}

// 驗證重新命名請求 (檔案與資料夾共用)
function validateRename(
  isFolder: boolean,
  newName: string,
) {
  if (!sanitizeName(newName) || isPeriodOnlyPathSegment(sanitizeName(newName))) return "請輸入有效的名稱";
  if (newName.length > MAX_FILE_NAME_LENGTH) return `檔案名稱最多 ${MAX_FILE_NAME_LENGTH} 個字元`;

  if (isFolder && newName.length > MAX_FOLDER_NAME_LENGTH) {
    return `資料夾名稱最多 ${MAX_FOLDER_NAME_LENGTH} 個字`;
  }

  return null;
}

// 驗證移動項目請求 (包含深度檢查)
function validateMoveTarget(
  targetPrefix: string,
  isFolder: boolean,
) {
  if (hasPeriodOnlyPathSegment(targetPrefix)) return "目標路徑無效";
  const targetDepth = getDepth(targetPrefix);

  if (targetDepth > MAX_FOLDER_DEPTH) {
    return "資料夾層數最多兩層，請選擇較淺的目標路徑";
  }

  if (isFolder && targetDepth + 1 > MAX_FOLDER_DEPTH) {
    return "移動後會超過資料夾層數上限（2 層）";
  }

  return null;
}

/**
 * GET: 取得媒體列表
 */
export async function GET(request: NextRequest) {
  try {
    const file = request.nextUrl.searchParams.get("file");
    if (file !== null) return await streamMedia(request, file);
    const prefix = request.nextUrl.searchParams.get("prefix") || "";
    const cursor = request.nextUrl.searchParams.get("cursor") || undefined;

    if (cursor && !isValidCursor(cursor)) {
      return NextResponse.json(
        { error: "無效的媒體清單游標", code: "INVALID_CURSOR" },
        { status: 400 },
      );
    }

    // 沒帶 limit 時也套用上限，避免 R2 預設一次列出 1000 筆。
    const limitParam = request.nextUrl.searchParams.get("limit") ?? "200";
    const limit = Number(limitParam);
    if (!/^\d+$/.test(limitParam) || limit < 1 || limit > 200) {
      return NextResponse.json(
        { error: "每頁數量必須是 1 到 200", code: "INVALID_LIMIT" },
        { status: 400 },
      );
    }

    const media = await listMedia(prefix, { cursor, limit });
    return NextResponse.json(media);
  } catch (error) {
    return errorResponse(error, "Failed to list media", "無法載入媒體列表");
  }
}

/**
 * POST: 處理資料夾建立與權限驗證
 */
export async function POST(request: NextRequest) {
  try {
    const authError = await requireAdmin(request);
    if (authError) return authError;

    const body = await readJsonObject(request);
    if (!body) return invalidRequestBody();

    if (body.action === "validate") {
      if (request.headers.get('x-admin-token') !== process.env.ADMIN_ACCESS_TOKEN) return badRequest("請重新登入");
      return startSession(request);
    }

    if (body.action === "logout") return endSession(request);
    if (body.action !== "create-folder") return badRequest("未知的請求");

    const prefix = parseOptionalString(body.prefix);
    if (prefix === null || typeof body.name !== "string") {
      return invalidRequestBody();
    }

    const validationError = validateCreateFolder(prefix, body.name);
    if (validationError) return badRequest(validationError);

    const folder = await createFolder(prefix, body.name);
    return NextResponse.json({ folder });
  } catch (error) {
    return errorResponse(error, "Failed to create folder", "建立資料夾失敗");
  }
}

/**
 * PATCH: 處理重新命名與移動
 */
export async function PATCH(request: NextRequest) {
  const completedKeys: string[] = [];
  try {
    const authError = await requireAdmin(request);
    if (authError) return authError;

    const body = await readJsonObject(request);
    if (!body) return invalidRequestBody();

    // 批次移動：將多個項目移動到同一個目標路徑
    if (body.action === "batch-move") {
      const items = parseBatchItems(body.items, MAX_MOVE_ITEMS_PER_REQUEST);
      if (!items) return badRequest(`請選擇 1 到 ${MAX_MOVE_ITEMS_PER_REQUEST} 個有效項目。`);
      if (!("targetPrefix" in body)) return badRequest("缺少目標路徑");
      const targetPrefix = parseOptionalString(body.targetPrefix);
      if (targetPrefix === null) return invalidRequestBody();

      const hasFolder = items.some((item) => item.isFolder);
      const moveError = validateMoveTarget(targetPrefix, hasFolder);
      if (moveError) return badRequest(moveError);

      await batchMove(items, targetPrefix, key => completedKeys.push(key));
      return NextResponse.json({ ok: true });
    }

    if (body.action !== "rename" && body.action !== "move") return badRequest("未知的請求");

    if (!body.key) return badRequest("缺少必要參數");
    if (typeof body.key !== "string") return invalidRequestBody();

    const isFolder = parseOptionalBoolean(body.isFolder);
    if (isFolder === null) return invalidRequestBody();

    if (body.action === "rename") {
      if (!body.newName) return badRequest("缺少必要參數");
      if (typeof body.newName !== "string") return invalidRequestBody();

      const renameError = validateRename(isFolder, body.newName);
      if (renameError) return badRequest(renameError);

      if (isFolder) {
        const folder = await renameFolder(body.key, body.newName);
        return NextResponse.json({ folder });
      }

      const media = await renameFile(body.key, body.newName);
      return NextResponse.json({ media });
    }

    if (!("targetPrefix" in body)) return badRequest("缺少目標路徑");
    const targetPrefix = parseOptionalString(body.targetPrefix);
    if (targetPrefix === null) return invalidRequestBody();

    const moveError = validateMoveTarget(targetPrefix, isFolder);
    if (moveError) return badRequest(moveError);

    if (isFolder) {
      const folder = await moveFolder(body.key, targetPrefix);
      return NextResponse.json({ folder });
    }

    const media = await moveFile(body.key, targetPrefix);
    return NextResponse.json({ media });
  } catch (error) {
    // 批次移動做到一半才失敗時，前面的項目已經搬走，讓畫面知道是哪些。
    const details = completedKeys.length ? { completedKeys } : undefined;
    return errorResponse(error, "Failed to update item", "操作失敗，請重新整理清單後確認結果。", { details });
  }
}

/**
 * DELETE: 刪除檔案或資料夾
 */
export async function DELETE(request: NextRequest) {
  try {
    const authError = await requireAdmin(request);
    if (authError) return authError;

    const body = await readJsonObject(request);
    if (!body) return invalidRequestBody();

    if (body.action !== "batch-delete") return badRequest("未知的請求");

    // 批次刪除：一次刪除多個檔案與資料夾
    const items = parseBatchItems(body.items, MAX_TRASH_ITEMS_PER_REQUEST);
    if (!items) return badRequest(`請選擇 1 到 ${MAX_TRASH_ITEMS_PER_REQUEST} 個有效項目。`);

    await batchDelete(items);
    return NextResponse.json({});
  } catch (error) {
    return errorResponse(error, "Failed to delete item", "刪除失敗");
  }
}
