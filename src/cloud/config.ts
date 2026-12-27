/**
 * Google OAuth 網頁用戶端 ID，結尾是 .apps.googleusercontent.com。
 * 這是公開識別值，不是密碼；填好才會顯示「雲端備份」。設定步驟見 docs/CLOUD_BACKUP.zh-TW.md。
 */
export const GOOGLE_CLIENT_ID: string = "48282974124-a546qdv9us26acrvr3i1jb1sc97hs979.apps.googleusercontent.com";

export const cloudEnabled = GOOGLE_CLIENT_ID !== "";
