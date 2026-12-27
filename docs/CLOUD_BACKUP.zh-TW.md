# 雲端備份設定

瀏覽器直接連到使用者自己的 Google 雲端硬碟，沒有會員系統、後端或資料庫。網站照常放在 Cloudflare，只需要一組 Google OAuth 用戶端 ID；填好之前，網站不會顯示「雲端備份」。

## 設定步驟（只做一次）

都在 [Google Cloud Console](https://console.cloud.google.com/) 完成：

1. **建立專案**，命名為 Promptary，再[啟用 Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)。
2. **設定 Google Auth Platform**：
   - 品牌：填名稱、首頁 `https://promptary.phcy0614.workers.dev/`，以及隱私權網址 `https://promptary.phcy0614.workers.dev/privacy.html`。
   - 資料存取：只加入 `.../auth/drive.file`。
   - 目標對象：選「外部」並發布。停在測試狀態時，只有名單上的人能使用。
3. **建立用戶端**：類型選「網頁應用程式」，在「已授權的 JavaScript 來源」加入 `https://promptary.phcy0614.workers.dev`。把用戶端 ID 填進 `src/cloud/config.ts`，再部署。

用戶端 ID 是公開識別值，不是密碼。**用戶端密鑰（client secret）用不到，不要放進程式碼。**

## 資料在哪裡

| 資料 | 位置 | 開發者看得到嗎 |
| --- | --- | --- |
| 收藏、圖片、筆記 | 使用者的瀏覽器，以及他自己硬碟裡的 `promptary-backup.zip` | 看不到 |
| 連結的信箱與帳號識別碼 | 使用者的瀏覽器 | 看不到 |
| 授權憑證（約一小時） | 瀏覽器的記憶體 | 看不到 |

## 備份與還原的規則

- 只有按下按鈕才會執行，不會自動同步。
- 備份固定更新同一個檔案，內容和「匯出」的 ZIP 相同，也可以從硬碟下載後用「匯入」還原。
- 雲端那份來自其他裝置，或收藏比這台多時，會先詢問再取代。
- 還原會先顯示新增、更新與保留的數量，確認後才寫入。相同收藏保留較新的版本；這台已刪除、但備份裡還有的收藏會回來。
- 單份備份上限為 100 MiB，和 ZIP 匯入相同。超過時不會上傳，雲端的舊備份也不會變。

## 程式位置

| 檔案 | 負責 |
| --- | --- |
| `src/cloud/config.ts` | Google OAuth 用戶端 ID |
| `src/cloud/account.ts` | 雲端硬碟授權、記住連結的帳號 |
| `src/cloud/drive.ts` | 尋找、上傳、下載，以及取代前的判斷 |
| `src/CloudBackup.tsx` | 雲端備份視窗 |
| `public/privacy.html` | 隱私權說明；資料存放方式改變時要一起改 |
| `public/_headers` | CSP 放行授權與硬碟會用到的 Google 網址 |

## 上線後的真機檢查

自動測試使用假的 Google 服務。設定完成後，請用真實帳號確認：

1. 按「連結 Google 雲端硬碟」，授權後顯示自己的信箱。
2. 備份後，雲端硬碟出現 `promptary-backup.zip`。
3. 在另一台裝置連結同一個帳號並還原，圖片都看得到。
4. 在 iPhone 的 Safari 和主畫面捷徑各試一次。
