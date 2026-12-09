# 部署操作說明

網站採 Google Apps Script HtmlService。先在新試算表完成試行，再用另一份空白試算表準備正式活動。兩份資料庫與 Drive 資料夾分開，試行資料保留在測試環境即可。

## 階段一　建立私人試算表

1. 以預計維護活動的教師 Google 帳號建立空白試算表，命名為「AI 數位素養繪本成果展」。維持「一般存取權」為「限制」。使用測試環境時，名稱加上「測試」。
2. 在電腦版 Google 試算表開啟「擴充功能 → Apps Script」。將專案命名為「AI 數位素養繪本成果展」。
3. 在 Apps Script 左側的「專案設定」複製「指令碼 ID」，供安裝程式使用。指令碼 ID 可提供給協助部署的人員，Google 密碼、OAuth 權杖和日後產生的教師代碼請留在自己的帳號內。

在 iPhone 上可先完成建立試算表與檢查分享設定。Google 試算表 App 若沒有「擴充功能」，可用 Safari 開啟試算表並選「要求桌面網站」。若仍無法打開 Apps Script 編輯器，後續的專案設定及授權需在電腦版介面完成。

## 階段二　從程式庫安裝程式

由可操作終端機且經教師授權的人員執行。整批安裝 `dist/gas/`，使用者無須逐檔建立或貼上程式碼。

1. 以擁有 Apps Script 專案編輯權的 Google 帳號，在 [Google Apps Script 使用者設定](https://script.google.com/home/usersettings) 啟用 Google Apps Script API。
2. 在專案的 Git 工作目錄使用 Node.js 22 或更新版本，建置並登入 clasp。

   ```sh
   npm ci
   npm run build
   npx --yes @google/clasp@3 login
   ```

3. 於程式庫根目錄建立本機 `.clasp.json`，將指令碼 ID 代入。請確認此 ID 對應此活動專用的空白 Apps Script 專案。`push` 會更新該遠端專案的程式檔案。

   ```json
   {
     "scriptId": "在此填入指令碼 ID",
     "rootDir": "dist/gas"
   }
   ```

4. 上傳建置成果，然後重新整理 Apps Script 編輯器，確認程式及 `Index.html` 已出現。

   ```sh
   npx --yes @google/clasp@3 push
   ```

5. 系統透過 Drive REST API 傳輸分段 PDF。使用 Apps Script 預設 Google Cloud 專案時，確認編輯器的「服務」有 Drive API。使用標準 Google Cloud 專案時，另外在 Google Cloud Console 啟用 Drive API。首次安裝 Google 授權由專案擁有者完成。 [clasp 安裝說明](https://github.com/google/clasp#readme) · [進階 Google 服務](https://developers.google.com/apps-script/guides/services/advanced#enable_advanced_services) · [Google Cloud API 啟用說明](https://cloud.google.com/service-usage/docs/enable-disable)

### iPhone 單檔安裝

當 iPhone 已開啟 Apps Script 編輯器，但沒有可授權的終端機或共用瀏覽器，可用 `npm run build:mobile` 產生 `dist/mobile/Code.gs`。`npm run preview` 的 `/install/` 頁面可一鍵複製。確認目標是本次活動的空白專案，在預設「程式碼.gs」內全選、貼上、儲存。此版內含同一套前後端，適用於單一來源檔案的專案。

在編輯器的「服務」旁點「＋」新增 Drive API v3。將專案時區設為 Asia/Taipei。接著依下方步驟初始化和部署。單檔封裝與剪貼簿可用性的本機測試無法取代實體 iPhone 與 Google 環境驗證。

## 階段三　初始化資料與取用教師代碼

1. 如需指定 Drive 母資料夾，先在 Apps Script「專案設定 → 指令碼屬性」新增 `DRIVE_PARENT_ID`，值為僅部署教師有存取權的資料夾 ID。保留資料夾「一般存取權」為「限制」並移除其他檢視者或編輯者。
2. 在 Apps Script 編輯器選取 `initializeDatabase_`，按「執行」。也可重新開啟試算表，從「繪本成果展 → 初始化資料庫」執行。以預計部署活動的教師帳號完成 Google 試算表、Drive、網路等權限授權。
3. 回到試算表檢查初始化後的分頁。到 Drive 確認已建立 PDF 及封面目錄。如使用指定母資料夾，檢查其上層分享設定，避免檔案因繼承權限而公開。
4. 在「專案設定 → 指令碼屬性」取用 `TEACHER_CODE`。代碼只交由有教師後臺權限的老師保管。避免放到儲存庫、GitHub Pages、班級共用文件或聊天截圖。

## 階段四　部署正式 Web App

1. 在 Apps Script 按「部署 → 新增部署作業」，類型選「網頁應用程式」。
2. 「執行身分」選部署教師帳號。存取權選擇學生能開啟的範圍。若校方允許「任何人」且學生使用課堂代碼，選擇該選項。若校方限制校內帳戶，選擇網域使用者，並確認學生的校內 Google 帳號可開啟。Google 的網址存取權由校方政策決定。作品、個資及評量另由後端角色及活動階段驗證。
3. 按「部署」並完成 Google 要求的授權。複製結尾為 `/exec` 的網址。`/dev` 網址僅供 Apps Script 專案編輯者測試。
4. 日後更新程式後，從「部署 → 管理部署作業」修改原部署並建立一個新版本。沿用原部署可保留已發給學生的 `/exec` 網址。 [Google Web App 部署說明](https://developers.google.com/apps-script/guides/web)

## 階段五　設定入口並測試實際連線

學生可直接開啟 `/exec`。HtmlService 同時提供登入、資料 API 和閱讀器。若需要 GitHub Pages 入口，待部署工作流程合併至 `main` 後依下列步驟設定。

1. 開啟 Repository「Settings → Secrets and variables → Actions → Variables」，新增 `EXPO_WEB_APP_URL`，值為 Apps Script 結尾為 `/exec` 的網址。此值是活動的公開入口。
2. 開啟「Settings → Pages」，將 Source 設為「GitHub Actions」。
3. 到「Actions → Publish exhibition launcher → Run workflow」，使用 `main` 執行。工作流程只會發佈 `dist/pages/`。待執行成功後，開啟該次部署顯示的 Pages 網址，點「開啟成果展」確認前往正確活動。 [GitHub Pages 發佈來源說明](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

### 實際連線檢查

1. 用教師瀏覽器開啟 `/exec`，使用 `TEACHER_CODE` 進教師後臺，確認能取得統計。
2. 在測試環境產生個人代碼。以登出的手機或無痕分頁登入另一個學生帳號，建立或加入組別，選取小型多頁 PDF 完成登錄。
3. 確認試算表出現作品、Drive 檔案以匿名編號命名且維持限制存取，再將測試活動切至展示與評量。以學生身分開啟 PDF、翻頁、評量，重開網站並核對進度。
4. 確認測試學生無法取得教師資料。以實際 iPhone／iPad 及學生將使用的網路，按[測試與驗收表](verification.md)驗證大型檔案、斷線及同時登入。檢查學校網路能從 `cdn.jsdelivr.net` 載入 PDF.js。
5. 正式試算表保留空白業務資料，由教師確認設定後開始登錄。不慎使用正式試算表進行試交時，先封存該試算表並以同一份建置成果綁定新的私人試算表。若需維持舊網址，先完成備份和復原規劃，再處理既有資料及存取設定。

## 正式上課前

- 設定活動為「作品登錄」，複核課程名稱、權重、評分規準及 PDF 容量上限。
- 依班級及座號批次發放個人代碼，逐人私下交付。
- 把正式 `/exec` 或已驗證的 Pages 入口提供給學生。先用學生裝置開啟再發佈至班級。
- 保管私人試算表、Drive 資料夾與 Apps Script 專案的編輯權限。
