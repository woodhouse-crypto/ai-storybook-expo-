# 測試結果與驗收表

## 本機測試

在專案目錄執行以下指令。Apps Script 測試使用記憶體中的 Google 試算表與 Drive 替身。測試資料在程序結束時清除，與正式試算表和 Drive 資料夾無關。

```sh
npm ci
npm test
npm run build
```

- `npm test` 的 8 項後端情境驗證通過。使用三組、六件作品，測了匿名清單、創作者歸屬、評量更新、後端權限、分段讀取、接近 20 MB 的上傳中斷續傳、教師統計、成績權重、獎項公布、更換 PDF、匿名 CSV 及逾期上傳清理。
- `npm run test:browser` 的 1 項端對端情境驗證通過。實際無頭 Chromium 以 390 × 844、768 × 1024、1440 × 900 三種視窗在三個獨立瀏覽器工作階段送件，核對第一頁縮圖、橫直式翻頁、同時閱讀、切換評量後保留草稿及頁碼、斷線重試、重新整理後的進度與教師後臺。瀏覽器測試使用類比的 Apps Script、Sheets 及 Drive，PDF.js 使用本機同版套件。
- `node tests/teacher-ui.test.cjs` 的 1 項教師介面驗證通過。使用 Chromium 模擬 iPhone 13 的觸控及視窗，測試學生搜尋、個人代碼核發、Drive 狀態、作品編輯、活動階段、教師評分和 CSV。
- `npm run build` 已產生 Apps Script Web App 與 Pages 入口兩組建置成果。真實 `/exec`、Google 服務與實體 iPhone／iPad 的驗收仍待部署。

如需執行瀏覽器測試，在專案目錄安裝測試用依賴及 Chromium。

```sh
npm install --no-save --package-lock=false playwright pdfjs-dist@5.6.205
npx playwright install chromium
npm run test:browser
node tests/teacher-ui.test.cjs
```

已有 Chromium 可設定 `EXPO_CHROMIUM` 指向瀏覽器執行檔。

## 上線驗收

建議在專屬測試部署使用至少三組及 1、2、3 件作品，包含個人、部分組員及全組創作。用兩個以上的學生登入情境確認同一作品可以收到自評和互評。

| 項目 | 驗收方式 | Google 環境 |
| --- | --- | --- |
| 組別、多件作品、創作者交叉關係 | 以不同組員登錄同組多件作品，確認每件可選不同作者、同人可跨作品 | 待驗證 |
| 唯一且匿名的作品資料 | 核對作品編號無重複。以學生端 Network／RPC 查看回傳，確認未包含創作者、組別、原始檔名或 Drive 所有權資訊 | 待驗證 |
| 任務完整、自評及互評分類 | 同一作品由創作者和非創作者送評，兩人都可取得所有作品，後臺分類與實際作者一致 | 待驗證 |
| 分數及選填回饋 | 少填一項無法送出。留空回饋可送出。同人覆評後紀錄仍只一筆 | 待驗證 |
| 進度恢復及評量截止 | 重整、換裝置登入。結算後試送評量，確認後端拒絕。查找未完成及最近評量 | 待驗證 |
| 斷線重試 | 網路離線時送出評量，確認未出現成功狀態，恢復網路後重試保存內容 | 待驗證 |
| 統計、教師分數、權重、獎項 | 核對自評和互評的獨立平均、份數、五項平均、權重、缺漏狀態、並列獎項及公開設定 | 待驗證 |
| 權限及資料匯出 | 嘗試無登入開啟受保護 PDF、學生存取後臺或送出他人資料。以 Excel 或 Sheets 開啟 CSV 核對中文及公式防護 | 待驗證 |
| iPhone、iPad、電腦 | 直接透過檔案選擇器上傳 PDF，使用直向及橫向操作展覽、評量及教師頁 | 待驗證 |
| PDF 格式驗證 | 將非 PDF 檔案改成 `.pdf` 後嘗試上傳，確認拒收。上傳有效 PDF 掃描檔及帶壓縮索引的 PDF | 待驗證 |
| PDF 封面與閱讀 | 驗證第一頁縮圖、直式與橫式比例、翻頁、跳頁、縮放、裝置支援的全螢幕，以及 PDF／評量雙向切換時的狀態保留 | 待驗證 |
| 大型與中斷 PDF | 上傳接近 20 MB 的 PDF，中途斷線再恢復，確認重試後沒有重複作品。在手機閱讀並檢查載入表現 | 待驗證 |
| 教師更新 PDF | 對已評作品更換多頁 PDF，確認警告顯示，以及頁數、封面和檔案版本均更新 | 待驗證 |
| 真實併發與 Google 配額 | 由多位學生並行寫入、上傳及閱讀不同檔案，檢查 Apps Script 和 Drive 配額、耗時及資料一致性 | 待驗證 |
| 測試資料隔離 | 使用另外的試算表、部署及 Drive 資料夾，查核正式環境只有正式資料 | 待驗證 |

## 測試結束後

本機類比資料隨測試程序結束。Google 試行用獨立試算表與 Drive 資料夾，正式環境使用空白資料庫。若要清除測試環境，先在 Apps Script 管理部署中封存測試部署，再檢查試算表及 Drive 資料夾名稱和 ID，確認其中沒有正式資料後才移至垃圾桶。

Drive 與 Apps Script 的限制可能因帳號、校方設定及用量而異。實際請求承載率及真實多人測試狀態以本表為準。 [Apps Script 配額](https://developers.google.com/apps-script/guides/services/quotas) · [Drive 可續傳上傳](https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable)
