import { useCallback, useEffect, useRef, useState } from "react";

import {
  ADMIN_SESSION_DURATION_MS,
  ADMIN_TOKEN_STORAGE_KEY,
  MAX_ADMIN_TOKEN_LENGTH,
} from "../constants";
import { jsonRequest } from "../request";
import { MessageTone } from "../types";
import type { OpenPasswordFn } from "./useDialogs";

type UseAdminAuthProps = {
  pushMessage: (text: string, tone: MessageTone) => void;
  openPassword: OpenPasswordFn;
};

const SESSION_EXPIRED = "管理模式已逾時，請重新輸入密碼。";

// 密碼僅用於登入。後續要求同時需要 HttpOnly Cookie 和記憶體中的隨機憑證。
export function useAdminAuth({ pushMessage, openPassword }: UseAdminAuthProps) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [expiresAt, setExpiresAt] = useState(0);
  const adminTimeoutRef = useRef<number>(undefined);
  // 同步保存最新 token，供非同步流程（如拖曳上傳）在 setState 尚未 flush 時讀取
  const adminTokenRef = useRef("");
  const validationVersionRef = useRef(0);

  // 清除管理員 Session (登出)
  const clearAdminSession = useCallback(
    (notice?: string) => {
      validationVersionRef.current += 1;
      const current = adminTokenRef.current;
      if (current) {
        void fetch('/api/media', {
          ...jsonRequest('POST', { action: 'logout' }, { 'x-admin-token': current }),
          keepalive: true,
        }).catch(() => {});
      }
      setIsAdmin(false);
      adminTokenRef.current = "";

      window.clearTimeout(adminTimeoutRef.current);

      if (notice) {
        pushMessage(notice, "info");
      }
    },
    [pushMessage],
  );

  // 驗證並套用 Token；通過時回傳 null，否則回傳原因，由密碼對話框顯示在輸入框下方。
  const validateAndApplyToken = useCallback(
    async (token: string): Promise<string | null> => {
      const version = ++validationVersionRef.current;
      const trimmed = token.trim();
      if (!trimmed) return "請輸入管理密碼。";
      if (trimmed.length > MAX_ADMIN_TOKEN_LENGTH) return `管理密碼最多 ${MAX_ADMIN_TOKEN_LENGTH} 個字。`;
      // 密碼放在 HTTP 標頭，瀏覽器只接受 Latin-1 字元；含中文時 fetch 會直接丟 TypeError。
      if (/[^\u0000-\u00ff]/.test(trimmed)) return "管理密碼含有無法傳送的字元，請改用半形英數與符號。";

      try {
        const response = await fetch("/api/media", {
          ...jsonRequest("POST", { action: "validate" }, { "x-admin-token": trimmed }),
          signal: AbortSignal.timeout(10000),
        });
        if (version !== validationVersionRef.current) return "驗證已中斷，請再試一次。";

        if (!response.ok) {
          const payload = await response.json().catch(() => null) as {
            remainingAttempts?: number;
            retryAfterMinutes?: number;
          } | null;

          if (response.status === 429) return `密碼錯誤次數過多，請於 ${payload?.retryAfterMinutes ?? 5} 分鐘後再試。`;
          if (response.status !== 401) return "管理驗證服務暫時無法使用，請稍後再試。";
          return typeof payload?.remainingAttempts === "number"
            ? `管理密碼不正確，還有 ${payload.remainingAttempts} 次機會。`
            : "管理密碼不正確，請再試一次。";
        }

        const { token: session } = await response.json() as { token?: unknown };
        if (version !== validationVersionRef.current) return "驗證已中斷，請再試一次。";
        if (typeof session !== 'string' || !session.startsWith('session.')) return "管理驗證服務暫時無法使用，請稍後再試。";
        setIsAdmin(true);
        adminTokenRef.current = session;
        window.clearTimeout(adminTimeoutRef.current);
        setExpiresAt(Date.now() + ADMIN_SESSION_DURATION_MS);
        adminTimeoutRef.current = window.setTimeout(() => {
          clearAdminSession(SESSION_EXPIRED);
        }, ADMIN_SESSION_DURATION_MS);
        pushMessage("已啟用管理模式", "success");
        return null;
      } catch {
        return "無法完成驗證，請檢查網路後重試。";
      }
    },
    [clearAdminSession, pushMessage],
  );

  // 請求輸入管理員 Token (用於敏感操作前)
  // 改用 App 內密碼對話框，驗證失敗時對話框會保持開啟讓使用者重試。
  const requestAdminToken = useCallback(
    async (message = "請輸入管理密碼以繼續") =>
      Boolean(adminTokenRef.current) || openPassword({ message, onSubmit: validateAndApplyToken }),
    [openPassword, validateAndApplyToken],
  );

  useEffect(() => {
    // 移除舊版留下的密碼。
    try { sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY); } catch { /* 儲存不可用 */ }
    return () => {
      validationVersionRef.current += 1;
      window.clearTimeout(adminTimeoutRef.current);
    };
  }, []);

  // 包裝過的 Fetch，自動帶入 Admin Token
  const authorizedFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const target = input instanceof Request ? input.url : String(input);
      if (new URL(target, location.href).origin !== location.origin) throw new Error('管理要求限同一來源');
      const headers = new Headers(init.headers || {});
      const token = adminTokenRef.current;
      if (token) {
        headers.set("x-admin-token", token);
      }
      const response = await fetch(input, { ...init, headers, redirect: 'error' });
      if (response.status === 401 && token && token === adminTokenRef.current) clearAdminSession(SESSION_EXPIRED);
      return response;
    },
    [clearAdminSession],
  );

  return {
    adminTokenRef,
    isAdmin,
    /** 這次登入的到期時間（毫秒），供畫面顯示剩餘分鐘。 */
    expiresAt,
    validateAndApplyToken,
    clearAdminSession,
    requestAdminToken,
    authorizedFetch,
  };
}
