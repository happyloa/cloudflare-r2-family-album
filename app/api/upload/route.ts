import { MAX_THUMB_BYTES } from '@/lib/upload/constants';

import { errorResponse, NO_STORE, noStoreJson as json } from "@/lib/api";
import { requireAdmin } from "@/lib/ensure-admin";
import { uploadFilesToR2 } from "@/lib/r2";
import { createLimitedRequest } from "@/lib/upload/body-limit";
import {
  type ValidatedUploadFile,
  validateMediaFile,
} from "@/lib/upload/media-validation";
import { getUploadLimits } from "@/lib/upload/policy";

const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

/** GET: 回傳目前 Worker 實際套用的上傳限制，僅供已驗證管理者使用。 */
export async function GET(request: Request) {
  const authError = await requireAdmin(request);
  if (authError) return authError;

  return json({ limits: getUploadLimits() });
}

/**
 * POST: 處理檔案上傳
 * 支援多檔案上傳，會先驗證大小與格式，再寫入 R2
 */
export async function POST(request: Request) {
  try {
    const authError = await requireAdmin(request);
    if (authError) return authError;

    const limits = getUploadLimits();
    const reject = (error: string, status = 400) => json({ error, limits }, status);
    const tooLargeMessage = `總容量超過 ${limits.maxTotalSizeMB}MB，請分批上傳。`;
    const maxTotalSizeBytes = limits.maxTotalSizeMB * 1024 * 1024;
    const maxRequestBytes = maxTotalSizeBytes + MULTIPART_OVERHEAD_BYTES;

    // 沒有 Content-Length 時得到 0，改由下面的串流上限把關。
    const contentLength = Number(request.headers.get("content-length"));
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      return json({ error: "無效的 Content-Length" }, 400);
    }
    if (contentLength > maxRequestBytes) return reject(tooLargeMessage, 413);

    // 即使 request 沒有 Content-Length，也在串流讀取時硬性限制 body 大小，避免直接讓
    // FormData parser 吃下接近 Worker 記憶體上限的 payload。
    const limitedRequest = createLimitedRequest(request, maxRequestBytes);
    let formData: FormData;
    try {
      formData = await limitedRequest.request.formData();
    } catch {
      return limitedRequest.didExceedLimit()
        ? reject(tooLargeMessage, 413)
        : reject("表單資料格式錯誤");
    }

    // 支援多檔案上傳，並在此集中取出所有 File 物件
    const files = formData
      .getAll("files")
      .filter((item): item is File => item instanceof File);
    const path = formData.get("path");
    const targetPath = typeof path === "string" ? path : "";

    if (!files.length) return reject("缺少檔案");

    // 檢查總檔案數量上限
    if (files.length > limits.maxFileCount) {
      return reject(`檔案數量超過上限 ${limits.maxFileCount} 個，請分批上傳。`);
    }

    // 檢查總容量上限
    const totalSizeBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (totalSizeBytes > maxTotalSizeBytes) return reject(tooLargeMessage);

    // MIME 和檔案前段 signature 都必須通過，不能只相信瀏覽器送來的 File.type。
    const validations = await Promise.all(
      files.map(async (file) => ({ file, result: await validateMediaFile(file, limits) })),
    );
    const invalidFiles: { name: string; reason: string }[] = [];
    const validFiles: ValidatedUploadFile[] = [];
    for (const [index, { file, result }] of validations.entries()) {
      if (!result.ok) {
        invalidFiles.push({ name: file.name, reason: result.reason });
        continue;
      }
      const thumbnail = formData.get('thumb-' + index);
      if (thumbnail !== null && (!(thumbnail instanceof File) || !result.contentType.startsWith('image/') ||
          thumbnail.size > MAX_THUMB_BYTES || thumbnail.size >= file.size ||
          !['image/webp', 'image/jpeg'].includes(thumbnail.type) || !(await validateMediaFile(thumbnail, limits)).ok)) {
        return reject('縮圖格式或大小不符');
      }
      validFiles.push({ file, contentType: result.contentType, thumbnail: thumbnail ?? undefined });
    }

    if (invalidFiles.length) {
      return json({ error: "無效的檔案", details: invalidFiles, limits }, 400);
    }

    const { media, failures } = await uploadFilesToR2(validFiles, targetPath);
    if (!failures.length) return json({ media, failures, limits }, 201);
    if (!media.length) {
      return json({ media, failures, limits, error: "沒有檔案成功上傳，請重試。" }, 502);
    }
    return json({ media, failures, limits, error: "部分檔案上傳失敗，已保留成功項目。" }, 207);
  } catch (error) {
    return errorResponse(error, "Upload failed", "上傳失敗，請稍後再試。", { headers: NO_STORE });
  }
}
