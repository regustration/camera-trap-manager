# 實作交付紀錄

## 摘要

- 分支 `feature/p7-naive-only`，基準 `4e9149d`，最後一筆實作提交 `9023423`（其後 `d8d0adc` 為 roadmap 文件）。
- 工作區尚未提交：只有 `.claude/`（本機工具設定，刻意不提交）。
- **已完成**：P7.2、P7.3、P8。**未開始**：P9、P10、P11、P12。未驗證的工作沒有標為完成。
- 未做合併、推送、部署，沒有清空或更動正式資料。
- 與計畫不同之處：側欄項目命名為「回收管理」；相機與佈設頁尚未放排程欄位，排程目前只在回收管理頁「調整排程」；`FormDialog`、`FloatingPanel`、`CardMenu` 延後到使用它們的頁面改版時處理。

| 階段 | 提交範圍 | 主要改動與入口 | 驗收結果 | 證據位置 | 未解問題 |
|---|---|---|---|---|---|
| P7.2 | `68f157c` `b4809dc` `e79a75c` `406e94a` | 共用元件移至 `components/shared/`；外觀設定、批次編輯改用共用元件 | 前端測試 154 項通過，瀏覽器實測見 roadmap | roadmap「P7.2 驗收紀錄」 | 日期欄月份無效時無分欄提示；成功儲存與 409 未對開發資料庫實測 |
| P7.3 | `2c88fa4` `996c306` `cdb45e4` `f35b665` | 確認框、訊息、登入、帳號、專案、成員、使用者管理改 Naive UI | 前端測試 158 項通過，入口 268.5 kB | roadmap「P7.3 驗收紀錄」 | 未以各角色與登入流程實測 |
| P8 | `317e517` `ce6575a` `9cc2680` `9023423` `d8d0adc` | 每佈設排程、出勤與逐台巡檢、照片、回收管理頁、首頁提醒 | API 16 項、前端 164 項通過；瀏覽器實測於資料庫複本 | roadmap「P8 驗收紀錄」；`apps/api/test/trips.integration.test.ts` | 深色模式、其他角色、介面重排程與照片上傳未實測 |
| P9–P12 | 無 | 無 | 未開始 | roadmap §10 | 見下方「下一個可執行的工作」 |

## 驗證結果

- `pnpm typecheck` 全專案通過。全量 `pnpm test`（P8 後端階段）：core 208、8、31，web 158，api 394，worker 12，全數通過。之後只重跑 `trips.integration.test.ts`（16 項）與 web（164 項）；**提交最後一批後未再跑全量測試**，審核時請先跑一次。API 與 worker 整合測試使用拋棄式資料庫 `ctm_test`，須依序執行。
- `pnpm check:css`：通過，無元件類別與 Tailwind 工具類別衝突。
- 正式入口 JS＋CSS gzip：基準 271.3 → P7.2 274.6 → P7.3 268.5 → P8 270.9 kB。試作模組不在入口；回收管理頁、日曆、批次編輯表單按需載入。公開報告 viewer 未改動，仍不含 Naive UI。
- 瀏覽器（P8，資料庫複本，桌面與 390px）：規劃出勤、缺下次日期的錯誤、2 個月週期建議 2027-02-21、連按儲存只寫入一次（版本 1）、排程套用、390px 無橫向溢出、首頁提醒與側欄項目。
- A01–A04：僅 API 整合測試涵蓋排程日期（月底、閏年、重排程、未到達、較舊紀錄）。匯入重試、事件數、檔名與匯出核對屬 P9–P12，**尚未驗證**。

## 資料與相容性

- 遷移 `20261221130000_p8_field_trips`：只新增欄位（`Deployment` 的 `retrievalMonths`、`nextRetrievalOn`、`lastVisitOn`、`scheduleStatus`；`Project.reminderLeadDays` 預設 7）與資料表（`FieldTrip`、`FieldVisit`、`VisitPhoto`、`ScheduleChange`）及列舉，不改動既有資料。已在空白拋棄式資料庫由頭套用驗證。
- 套用順序：先備份 `pnpm db:backup`，再 `pnpm --filter @ctm/db exec prisma migrate deploy`，最後啟動新版 API。開發資料庫 `ctm` **尚未套用**，套用前執行中的開發 API 在佈設查詢會出錯。
- 回退：還原備份；新增物件獨立，也可還原到前一版程式後保留未使用的欄位與資料表。
- 權限：讀取需檢視者以上，寫入需專案管理員，非成員得 404；API 測試涵蓋跨專案存取。照片限 JPEG／PNG／WebP、10 MB、每次巡檢 10 張，並檢查檔頭。歸檔鎖定與舊批次相容性未改動。
- 舊網址：既有頁面網址未變，新增 `/p/:id/trips`。
- 其他：`vite.config.ts` 代理目標可用 `API_PROXY_TARGET` 覆寫。`FieldVisit.importBatchId`（唯一、可為空）已預留給 P9，目前未連接匯入。
- 本機暫存（可清除）：API 埠 3001、vite 埠 5181、資料庫 `ctm_p8_dev`、`%TEMP%/ctm-p8-storage`。

### 下一個可執行的工作

1. **P9**：匯入完成時把 `FieldVisit.importBatchId` 設為批次並將巡檢轉為已匯入；匯入失敗可重試；首頁待辦數與清單一致；歷史批次、歸檔、解鎖保留。
2. **P10**：先讓匯入自行確認目的地，再把佈設與批次切換移入媒體頁，加事件小卡，維持舊網址。
3. **P11**：批次選單與全螢幕專注標記。
4. **P12**：每事件一列、含所有檔名的 CSV；成果頁、清理舊樣式、README、`architecture.html` 與產品計畫更新（`architecture.html` 變動時須同步已發布的 artifact）。
