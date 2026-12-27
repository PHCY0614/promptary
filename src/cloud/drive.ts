/** 使用者自己的 Google 雲端硬碟：尋找、上傳與下載備份。瀏覽器直接連 Google，不經過其他伺服器。 */
import { MAX_ZIP_BYTES } from "../backup";
import { ErrorCode, fail } from "../i18n/errorCodes";
import { accessToken, dropToken } from "./account";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FIELDS = "id,modifiedTime,size,appProperties";
const LAST_KEY = "promptary_cloud_last";
export const BACKUP_NAME = "promptary-backup.zip";

export interface CloudBackupFile {
  id: string;
  modifiedTime: string;
  size?: string;
  appProperties?: { collections?: string };
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const token = accessToken();
  if (!token) return fail(ErrorCode.cloudExpired);
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  } catch { return fail(ErrorCode.cloudOffline); }
  if (response.ok) return response;
  const reason = (await response.json().catch(() => null))?.error?.errors?.[0]?.reason;
  if (response.status === 401) { dropToken(); return fail(ErrorCode.cloudExpired); }
  if (reason === "insufficientPermissions") { dropToken(); return fail(ErrorCode.cloudScopeMissing); }
  if (reason === "storageQuotaExceeded") return fail(ErrorCode.cloudQuota);
  return fail(ErrorCode.cloudFailed);
}

export async function findBackup(): Promise<CloudBackupFile | null> {
  const query = new URLSearchParams({
    q: "trashed = false and appProperties has { key='app' and value='promptary' }",
    orderBy: "modifiedTime desc",
    pageSize: "1",
    fields: `files(${FIELDS})`,
  });
  return (await (await call(`${API}?${query}`)).json()).files?.[0] ?? null;
}

/** 固定更新同一個檔案，不會越存越多；舊內容由雲端硬碟的版本紀錄暫時保留。 */
export async function uploadBackup(existing: CloudBackupFile | null, zip: Blob, collections: number): Promise<CloudBackupFile> {
  const start = await call(`${UPLOAD}${existing ? `/${encodeURIComponent(existing.id)}` : ""}?uploadType=resumable&fields=${FIELDS}`, {
    method: existing ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: BACKUP_NAME,
      mimeType: "application/zip",
      appProperties: { app: "promptary", collections: String(collections) },
    }),
  });
  const target = start.headers.get("location");
  if (!target?.startsWith("https://www.googleapis.com/")) return fail(ErrorCode.cloudFailed);
  return (await call(target, { method: "PUT", body: zip })).json();
}

export async function downloadBackup(file: CloudBackupFile): Promise<File> {
  if (Number(file.size ?? 0) > MAX_ZIP_BYTES) return fail(ErrorCode.importZipTooLarge);
  const response = await call(`${API}/${encodeURIComponent(file.id)}?alt=media`);
  try {
    return new File([await response.blob()], BACKUP_NAME, { type: "application/zip" });
  } catch { return fail(ErrorCode.cloudOffline); }
}

// ── 這台裝置上次備份或還原的是雲端哪一版 ──
function versionOf(file: CloudBackupFile) { return `${file.id}@${file.modifiedTime}`; }

export function rememberVersion(file: CloudBackupFile) {
  try { localStorage.setItem(LAST_KEY, versionOf(file)); } catch { /* 記不住時，下次備份會多問一次 */ }
}

/**
 * 覆蓋前是否要先問：雲端那份不是這台裝置存的（例如換了新裝置），
 * 或雲端的收藏比較多（例如剛清除過本機資料）。
 */
export function needsConfirm(file: CloudBackupFile | null, localCount: number): boolean {
  if (!file) return false;
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* 視為沒有紀錄 */ }
  return last !== versionOf(file) || Number(file.appProperties?.collections ?? 0) > localCount;
}
