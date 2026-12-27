# 雲端備份設定

登入和備份需要一個 Firebase 專案。設定完成前，網站不會顯示「雲端備份」。建議另開新專案，不要和其他 App 共用：使用者名單才不會混在一起，Google 授權畫面也會顯示正確的名稱。

## 設定步驟（只做一次）

1. **建立專案**：到 [Firebase Console](https://console.firebase.google.com/) 新增名為 Promptary 的專案。不要建立 Firestore 或其他資料庫。
2. **開啟登入**：Authentication → Sign-in method，只啟用 Google。
3. **新增網頁應用程式**：專案設定 → 你的應用程式 → 網頁，記下 `apiKey`。
4. **啟用 Drive API**：到 [Google Cloud Console](https://console.cloud.google.com/apis/library/drive.googleapis.com)，選同一個專案後按「啟用」。
5. **設定 OAuth 用戶端**：Google Cloud Console → Google Auth Platform → 用戶端，打開 Firebase 自動建立的網頁用戶端，在「已授權的 JavaScript 來源」加入 `https://promptary.phcy0614.workers.dev`，並記下用戶端 ID。
6. **設定授權畫面**：同樣在 Google Auth Platform，
   - 品牌：填名稱、首頁，以及隱私權網址 `https://promptary.phcy0614.workers.dev/privacy.html`。
   - 資料存取：加入 `openid`、`email` 和 `.../auth/drive.file`。
   - 目標對象：選「外部」並發布。停在測試狀態時，只有名單上的人能登入。
7. **填入設定**：把 `apiKey` 和用戶端 ID 填進 `src/cloud/config.ts`，再部署。這兩個值會出現在每位訪客的瀏覽器裡，不是密碼。**用戶端密鑰（client secret）用不到，不要放進程式碼。**

## 資料在哪裡

| 資料 | 位置 | 開發者看得到嗎 |
| --- | --- | --- |
| 信箱、Google 帳號識別碼、建立與登入時間 | Firebase Authentication | 看得到 |
| 收藏、圖片、筆記 | 使用者的瀏覽器，以及他自己硬碟裡的 `promptary-backup.zip` | 看不到 |
| 授權憑證（約一小時） | 瀏覽器的記憶體 | 看不到 |

登入時不要求 `profile` 權限，所以不會取得姓名與頭像。

## 備份與還原的規則

- 只有按下按鈕才會執行，不會自動同步。
- 備份固定更新同一個檔案，內容和「匯出」的 ZIP 相同，也可以從硬碟下載後用「匯入」還原。
- 雲端那份來自其他裝置，或收藏比這台多時，會先詢問再取代。
- 還原會先顯示新增、更新與保留的數量，確認後才寫入。相同收藏保留較新的版本；這台已刪除、但備份裡還有的收藏會回來。
- 單份備份上限為 100 MiB，和 ZIP 匯入相同。超過時不會上傳，雲端的舊備份也不會變。

## 程式位置

| 檔案 | 負責 |
| --- | --- |
| `src/cloud/config.ts` | Firebase 與 OAuth 的公開識別值 |
| `src/cloud/account.ts` | Google 登入、授權、登記帳號 |
| `src/cloud/drive.ts` | 尋找、上傳、下載，以及取代前的判斷 |
| `src/CloudBackup.tsx` | 雲端備份視窗 |
| `public/privacy.html` | 隱私權說明；資料存放方式改變時要一起改 |
| `public/_headers` | CSP 放行登入與硬碟會用到的 Google 網址 |

## 上線後的真機檢查

自動測試使用假的 Google 服務。設定完成後，請用真實帳號確認：

1. 登入後，Firebase 的使用者名單出現這個帳號。
2. 備份後，雲端硬碟出現 `promptary-backup.zip`。
3. 在另一台裝置登入同一個帳號並還原，圖片都看得到。
4. 在 iPhone 的 Safari 和主畫面捷徑各試一次。
