/**
 * 使用者自己的 Google 雲端硬碟授權。
 * 沒有會員系統、後端或資料庫；連結的信箱只記在這台裝置，用來顯示與避免選錯帳號。
 */
import { ErrorCode, fail } from "../i18n/errorCodes";
import { GOOGLE_CLIENT_ID } from "./config";

/** 只能存取 Promptary 自己建立的檔案，看不到硬碟裡的其他內容。 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const ACCOUNT_KEY = "promptary_cloud_account";

export interface CloudAccount { id: string; email: string }

interface TokenResponse { access_token?: string; expires_in?: number | string; scope?: string; error?: string }
interface TokenClient { requestAccessToken(): void }
interface GoogleOAuth {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    login_hint?: string;
    callback: (response: TokenResponse) => void;
    error_callback: (error: { type?: string }) => void;
  }): TokenClient;
}

function googleOAuth(): GoogleOAuth | undefined {
  return (globalThis as { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;
}

// ── Google 授權程式：開啟雲端備份視窗時才載入 ──
let loading: Promise<void> | null = null;
export function loadGoogle(): Promise<void> {
  if (googleOAuth()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    const failed = () => { loading = null; script.remove(); reject(new Error(ErrorCode.cloudOffline)); };
    script.onload = () => (googleOAuth() ? resolve() : failed());
    script.onerror = failed;
    document.head.appendChild(script);
  });
  return loading;
}

// ── 通行證：約一小時有效，只放記憶體 ──
let pass: { token: string; until: number } | null = null;
export function accessToken(): string | null {
  return pass && pass.until > Date.now() ? pass.token : null;
}
export function dropToken() { pass = null; }

// ── 這台裝置記得的帳號 ──
export function readAccount(): CloudAccount | null {
  try {
    const value = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null");
    return typeof value?.id === "string" && typeof value?.email === "string" ? { id: value.id, email: value.email } : null;
  } catch { return null; }
}

export function disconnect() {
  dropToken();
  try { localStorage.removeItem(ACCOUNT_KEY); } catch { /* 瀏覽器不允許儲存 */ }
}

function requestToken(hint?: string): Promise<{ token: string; until: number }> {
  return new Promise((resolve, reject) => {
    const oauth = googleOAuth();
    if (!oauth) { reject(new Error(ErrorCode.cloudOffline)); return; }
    oauth.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,
      include_granted_scopes: false,
      login_hint: hint,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error === "access_denied" ? ErrorCode.cloudCancelled : ErrorCode.cloudLoginFailed));
        } else if (!(response.scope ?? "").split(" ").includes(DRIVE_SCOPE)) {
          // Google 的同意畫面可以單獨取消勾選雲端硬碟。
          reject(new Error(ErrorCode.cloudScopeMissing));
        } else {
          // 提早五分鐘視為過期，避免傳到一半失效。
          resolve({ token: response.access_token, until: Date.now() + (Number(response.expires_in ?? 3600) - 300) * 1000 });
        }
      },
      error_callback: (error) => reject(new Error(
        error.type === "popup_closed" ? ErrorCode.cloudCancelled
          : error.type === "popup_failed_to_open" ? ErrorCode.cloudPopupBlocked : ErrorCode.cloudLoginFailed,
      )),
    }).requestAccessToken();
  });
}

async function whoIs(token: string): Promise<CloudAccount> {
  let response: Response;
  try {
    response = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)", { headers: { Authorization: `Bearer ${token}` } });
  } catch { return fail(ErrorCode.cloudOffline); }
  const user = (await response.json().catch(() => null))?.user;
  if (!response.ok || typeof user?.permissionId !== "string" || typeof user?.emailAddress !== "string") return fail(ErrorCode.cloudLoginFailed);
  return { id: user.permissionId, email: user.emailAddress };
}

/**
 * 取得通行證。必須直接由點擊觸發，否則瀏覽器會擋下 Google 視窗。
 * 已連結時選到別的帳號會被拒絕，避免把收藏傳到別人的硬碟。
 */
export async function connect(): Promise<CloudAccount> {
  const known = readAccount();
  if (known && accessToken()) return known;
  const granted = await requestToken(known?.email);
  const account = await whoIs(granted.token);
  if (known && known.id !== account.id) return fail(ErrorCode.cloudWrongAccount);
  if (!known) {
    try { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account)); } catch { return fail(ErrorCode.storagePermission); }
  }
  pass = granted;
  return account;
}
