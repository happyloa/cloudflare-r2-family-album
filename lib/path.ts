// 共用的路徑處理純函式（client 與 server 共用，避免重複實作）

// Stored object keys keep their inner characters; only normalize the boundary.
// 用掃描而非 /\/+$/：該樣式遇到大量斜線時，比對時間呈平方成長。
export const trimTrailingSlashes = (value: string) => {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
};
export const trimSlashes = (value: string) => {
  let start = 0;
  while (value[start] === '/') start++;
  return trimTrailingSlashes(value.slice(start));
};
export const normalizePath = (path: string) => trimSlashes(path).trim();

// 清理單一名稱片段：移除不合法字元與控制字元（例如貼上的 tab），並去除前後空白
export const sanitizeName = (value: string) =>
  value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/g, "").trim();
// R2 object keys are not filesystem paths, but URL parsers commonly normalize
// standalone "." and ".." segments. Keep this check separate from
// `sanitizeName`: callers that operate on an already-stored key must be able to
// decide whether to reject it safely instead of silently rewriting the key.
export const isPeriodOnlyPathSegment = (value: string) => {
  const normalized = value.trim();
  return normalized === "." || normalized === "..";
};

export const hasPeriodOnlyPathSegment = (path: string) =>
  path.split("/").some(isPeriodOnlyPathSegment);


// 清理完整路徑：逐段清理後重新組合
export const sanitizePath = (value: string) =>
  value
    .split("/")
    // 瀏覽既有資料夾時不移除控制字元，名稱含 tab 的舊資料夾仍進得去。
    .map((segment) => segment.replace(/[<>:"/\\|?*]+/g, "").trim())
    .filter(Boolean)
    .join("/");

// 非空的路徑片段
export const getPathSegments = (path: string) => path.split("/").filter(Boolean);

// 計算路徑深度
export const getDepth = (path: string) => getPathSegments(path).length;

// 麵包屑：每一層的名稱與到該層為止的路徑
export const getPathTrail = (path: string) =>
  getPathSegments(path).map((label, index, parts) => ({ label, key: parts.slice(0, index + 1).join("/") }));

// key 最後一段的名稱，以及它所在的資料夾。照字串切、不略過空片段，既有的 key 才不會被悄悄改寫。
export const getBaseName = (key: string) => key.slice(key.lastIndexOf("/") + 1);
export const getParentPath = (key: string) => key.slice(0, Math.max(0, key.lastIndexOf("/")));
