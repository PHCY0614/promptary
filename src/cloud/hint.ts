// 雲端備份上線的一次性提示，做法與 theme.ts 的淺色模式提示相同。
export const CLOUD_HINT_SEEN_KEY = "promptary-cloud-hint-seen";

export function hasSeenCloudHint(): boolean {
  try {
    return localStorage.getItem(CLOUD_HINT_SEEN_KEY) === "true";
  } catch {
    return true; // 儲存被封鎖時記不住，寧可不顯示也不要每次都跳出。
  }
}

export function markCloudHintSeen() {
  try {
    localStorage.setItem(CLOUD_HINT_SEEN_KEY, "true");
  } catch {
    /* hint is best-effort */
  }
}
