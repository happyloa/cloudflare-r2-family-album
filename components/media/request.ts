/** 帶 JSON 內容的請求設定。管理憑證由 authorizedFetch 加上；登入與登出直接呼叫 fetch，才另外傳標頭。 */
export const jsonRequest = (method: 'POST' | 'PATCH' | 'DELETE', body: object, headers?: Record<string, string>): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});
