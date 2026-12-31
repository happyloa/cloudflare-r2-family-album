import { useCallback, useState } from 'react';

/** onSubmit 通過時回傳 null，否則回傳要顯示在輸入框下方的原因。 */
type PasswordOptions = { message: string; onSubmit: (value: string) => Promise<string | null> };
type ConfirmOptions = { title: string; message: string; confirmLabel: string; danger: boolean };
type Answer = { resolve: (value: boolean) => void };
export type PasswordRequest = PasswordOptions & Answer;
export type ConfirmRequest = ConfirmOptions & Answer;
export type OpenPasswordFn = (opts: PasswordOptions) => Promise<boolean>;
export type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

/**
 * useDialogs Hook: 以 Promise 驅動的 App 內對話框，取代原生 window.prompt / window.confirm。
 * - openPassword：開啟密碼輸入框，由呼叫端提供 onSubmit 做驗證（驗證失敗時對話框會保持開啟）。
 * - confirm：開啟確認框，resolve true/false。
 */
export function useDialogs() {
  const [passwordReq, setPasswordReq] = useState<PasswordRequest | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);

  const openPassword = useCallback(
    (opts: PasswordOptions) => new Promise<boolean>((resolve) => setPasswordReq({ ...opts, resolve })),
    []
  );

  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmReq({ ...opts, resolve })),
    []
  );

  const closePassword = useCallback((value: boolean) => {
    setPasswordReq((req) => {
      req?.resolve(value);
      return null;
    });
  }, []);

  const closeConfirm = useCallback((value: boolean) => {
    setConfirmReq((req) => {
      req?.resolve(value);
      return null;
    });
  }, []);

  return { passwordReq, confirmReq, openPassword, confirm, closePassword, closeConfirm };
}
