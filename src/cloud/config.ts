/**
 * Firebase 專案的公開識別值（不是密碼，會出現在每位訪客的瀏覽器中）。
 * 兩格都填好才會顯示「雲端備份」；設定步驟見 docs/CLOUD_BACKUP.zh-TW.md。
 */
export const cloudConfig = {
  /** Firebase 專案設定裡的 Web API Key */
  apiKey: "",
  /** 同一個專案的 OAuth 網頁用戶端 ID，結尾是 .apps.googleusercontent.com */
  clientId: "",
};

export const cloudEnabled = Boolean(cloudConfig.apiKey && cloudConfig.clientId);
