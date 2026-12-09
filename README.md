# AI 數位素養繪本成果展

新北高中「媒體識讀與資訊策展」｜授課教師 張木嘉老師｜預定使用 2026 年 12 月 10 日

學生以個人代碼建立身分及組別，登錄匿名編號的 PDF 繪本，閱讀並完成所有作品的評量。教師管理作品與創作者、控制活動階段、追蹤進度、結算成績並確認公開獎項。活動資料與規準可由教師調整，時間以臺灣時間為準。

## 開始使用

- [部署操作說明](docs/deploy.md)
- [教師操作說明](docs/teacher.md)
- [學生操作說明](docs/student.md)
- [測試結果與驗收表](docs/verification.md)

## 本機開發

使用 Node.js 22 以上版本，在專案目錄執行。

```sh
npm ci
npm test
npm run build
npm run preview
```

`web/` 包含響應式介面，`apps-script/` 包含 Apps Script 伺服器程式。`npm run build` 產生上傳至 Apps Script 專案的 `dist/gas/`，以及可選用的 GitHub Pages 活動入口 `dist/pages/`。本機預覽供介面與類比資料檢查，正式 Google 帳戶授權、資料寫入及 PDF 傳輸須使用已部署的 Web App 驗證。

## 技術架構

```text
手機、平板、電腦
  └─ Apps Script HtmlService 網站
       └─ google.script.run → Apps Script 後端
            ├─ Google 試算表：設定、身分、作品、評量、統計
            └─ Google Drive：PDF 和封面縮圖
```

Google Apps Script 的 ContentService 回應可能重新導向至 `script.googleusercontent.com`。跨來源的 JSON 請求會受預檢與驗證限制。介面因此由 HtmlService 提供，頁面透過 `google.script.run` 呼叫後端。PDF 閱讀器也透過相同授權通道取得資料，學生的瀏覽器不會收到 Drive 檔案 ID 或受保護的資料夾連結。GitHub Pages 可作為公開入口，正式活動連線會開啟 Web App。 [ContentService 重新導向](https://developers.google.com/apps-script/guides/content#redirects) · [HtmlService 後端呼叫](https://developers.google.com/apps-script/guides/html/communication)

- 教師代碼置於 Apps Script 專案的指令碼屬性，由後端驗證。個人代碼可綁定班級和座號，建議逐人私下發放。
- 瀏覽器允許網站儲存時可恢復登入及未送出的評量草稿。若 iPhone 或 iPad 的隱私設定阻擋儲存，重新開站時可能需要輸入個人代碼，已確認送出的評量會從後端恢復。
- 作品與創作者分開儲存。後端以作品的創作者歸屬判定自評及互評，並以學生和作品的組合更新評量。
- 展覽資料由後端以允許清單產生。匿名作品編號與組別、創作者及提交順序無關。成果階段只顯示教師確認公開的獎項及選擇揭曉的創作者。
- Drive 中的 PDF 使用匿名編號命名，保留學生繪本內容及原始 PDF 位元組。PDF 頁面、文件屬性與嵌入中繼資料可能含有作者資訊。
- PDF 預設上限為 20 MB，教師可在 1 至 50 MB 之間調整。瀏覽器分段上傳並依閱讀需求取得資料。PDF.js 與字型資料由 jsDelivr 提供，學生的 PDF 由後端授權通道取得。真實 Google 執行環境的傳輸上限、配額及多人使用情形見驗收表。
- 目前一個試算表對應一個活動。重複使用時，使用同一套程式建立新試算表及 Web App，即可保留舊活動紀錄。
