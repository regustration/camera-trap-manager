# 實作交付紀錄

## 摘要

- 分支 `feature/p7-naive-only`，基準 `4e9149d`。最後一筆實作提交見 `git log`（`feat(web): add the event record sheet…` 與其後的 `perf`、`docs`、`chore` 提交）。
- 工作區尚未提交：只有 `.claude/`（本機工具設定，刻意不提交）。
- **P7.2–P12 全部完成**，各階段的驗收紀錄、偏差與未能實測項目寫在 [roadmap §10](roadmap.md#ui-rollout)。未做合併、推送、部署，沒有清空或更動正式資料庫。
- 與計畫不同之處（詳見 roadmap 各階段「偏差」）：
  1. 側欄項目命名「回收管理」「媒體」「校時與檔案」；「媒體」是原搜尋頁加上範圍列與檔案／事件切換，**沒有併入校時與檔案頁**。
  2. 校時的布設由頁面上的布設選單決定，**沒有另做「預覽列出影響批次」**。
  3. 事件紀錄表的篩選列在匯出頁自成一組（布設、批次、日期、標記、關鍵字），**沒有讓統計、地圖、報告與匯出共用同一個篩選與操作列元件**；它與媒體頁共用後端篩選函式 `search-filter.ts`。
  4. 試作的 `p7/BatchPicker.vue` 保留在試作頁，正式入口使用新元件 `components/tagging/BatchPicker.vue`。
  5. 排程目前只在回收管理頁調整，相機與佈設頁沒有排程欄位。`FormDialog`、`FloatingPanel`、`CardMenu` 沒有改成 Naive UI（見 roadmap P7.3 延後項）。

| 階段 | 提交範圍 | 主要改動與入口 | 驗收結果 | 證據位置 | 未解問題 |
|---|---|---|---|---|---|
| P7.2 | `68f157c` `b4809dc` `e79a75c` `406e94a` | 共用元件移至 `components/shared/`；外觀設定、批次編輯改用共用元件 | 前端測試通過，瀏覽器實測見 roadmap | roadmap「P7.2 驗收紀錄」 | 日期欄月份無效時的提示行為只測了一種輸入 |
| P7.3 | `2c88fa4` `996c306` `cdb45e4` `f35b665` | 確認框、訊息、登入、帳號、專案、成員、使用者管理改 Naive UI | 前端測試通過，入口 268.5 kB | roadmap「P7.3 驗收紀錄」 | 未以各角色與登入流程逐一實測 |
| P8 | `317e517` `ce6575a` `9cc2680` `9023423` `d8d0adc` | 每佈設排程、出勤與逐台巡檢、照片、回收管理頁、首頁提醒；遷移 `20261221130000_p8_field_trips` | API `trips.integration.test.ts` 16 項；瀏覽器實測於資料庫複本 | roadmap「P8 驗收紀錄」 | 深色模式與其他角色畫面未逐一實測 |
| P9 | `906f247` `c78b93d` `4222409` | 巡檢與匯入批次一對一連結、待匯入與歷史批次分頁、上傳與收件匣自動連結、首頁待匯入待辦 | API `recovery.integration.test.ts` 8 項；瀏覽器實測 | roadmap「P9 驗收紀錄」 | 真的上傳影片與收件匣指派只有 API 測試 |
| P10 | `786ee8d` `12d9a48` `67465aa` | 事件小卡 API 與頁面、媒體頁檔案／事件切換、預覽、範圍列取代側欄布設／批次選單、網址相容 | API `event-cards.integration.test.ts` 7 項；瀏覽器實測 | roadmap「P10 驗收紀錄」 | 見上方偏差 1、2；窄螢幕與深色未逐頁 |
| P11 | `0da2f5b` `67465aa` | 批次選單、專注標記工作區、草稿保護、側欄「開始標記」按鈕（移除「標記事件」項目） | web `batchPicker.test.ts` 5 項；瀏覽器實測 | roadmap「P11 驗收紀錄」 | 全螢幕、影片播放與快捷鍵、輸入法組字未能實測 |
| P12 | `58e369f` `f38f857` `54eb1d0` `ee3cdce` `4ec1051` | 事件紀錄表 CSV（API、匯出頁面板）、範例檔、README、architecture.html、product-plan 更新 | API `event-sheet.test.ts` 6 項、`event-sheet.integration.test.ts` 5 項；瀏覽器以資料庫複本下載與核對 | roadmap §10（P12 紀錄見下方）；`docs/samples/event-sheet-sample.csv` | 見偏差 3 |

## 驗證結果

- 命令與環境：Windows 11、Node（專案版本）、PostgreSQL 本機。API 與 worker 整合測試用拋棄式資料庫 `ctm_test`，循序執行。
- `pnpm typecheck`：全專案通過。
- `pnpm test`（最後一次完整執行，P12 全部提交後）：core 208、packages 8 與 31、web 175、api 421、worker 12，**全數通過，0 失敗，0 跳過**。
- `pnpm check:css`：通過，無元件類別與 Tailwind 工具類別衝突。
- `git diff --check 4e9149d HEAD`：無空白錯誤。
- 正式入口 JS＋CSS gzip：基準 271.3 → P8 270.9 → P9 269.6 → P10 267.2 → P11 278.3 → P12 278.5 kB（+2.7%）。媒體頁、批次選單、事件紀錄表面板、回收管理頁、日曆按需載入。公開報告 viewer 與 `packages/report-view` 沒有引用 Naive UI（原始碼與套件檔皆已檢查）。
- 瀏覽器（built-in browser，資料庫複本 `ctm_p8_dev`；桌面為主，P8、P11 含 390px）：
  - 回收管理與排程、待匯入、日期不符確認、首頁待辦點入對應分頁（P8、P9）。
  - 媒體頁事件模式、預覽、Esc 回到原卡片、從小卡進入標記、上一頁還原；舊網址 `files?batch=all&filter=SUSPECT`、`events?batch=`、不存在的布設（P10）。
  - 側欄「開始標記」→ 批次選單（預設只看待標記）→ Enter 進入第一個未標記事件 → 按 H 快速標記 → 自動跳到同批下一個 → 有草稿時換批出現確認、選「繼續標記」留在原處 → 退出確認後回儀表板（P11）。
  - 匯出頁事件紀錄表：選項與摘要「310 個事件（307 已標記、3 未標記），共 428 個檔案」，CSV 下載 312 行（含表頭），檔名欄列出真實檔名、時區欄 `Asia/Taipei (UTC+08:00)`（P12）。
- A01–A04：排程日期、待匯入（A02 失敗後重試、A03 不產生空批次）、檔名與事件列出由 API 整合測試涵蓋；**沒有在瀏覽器以真實影片走完整條 A01–A04 流程**（資料庫複本沒有影片檔，沒有掃描器）。
- 角色與專案隔離：以 API 測試驗證（非成員 404／403、跨專案的布設與批次 ID 匹配不到資料、檢視者可匯出但不能寫入）。**未用各角色在瀏覽器逐頁登入。**

## 資料與相容性

- 遷移：只有 `20261221130000_p8_field_trips`（P9–P12 沒有新增遷移）。只新增欄位（`Deployment` 的 `retrievalMonths`、`nextRetrievalOn`、`lastVisitOn`、`scheduleStatus`；`Project.reminderLeadDays` 預設 7）與資料表（`FieldTrip`、`FieldVisit`、`VisitPhoto`、`ScheduleChange`），不更動既有資料。已在空白的拋棄式資料庫由頭套用驗證。
- 套用順序：先備份 `pnpm db:backup`，再 `pnpm --filter @ctm/db exec prisma migrate deploy`，最後啟動新版 API。**開發資料庫 `ctm` 尚未套用**，套用前執行中的開發 API 在佈設查詢會出錯。
- 回退：還原備份；新增物件獨立，也可還原到前一版程式後保留未使用的欄位與資料表。
- 新增 API：`/api/projects/:id/recovery`、`/api/visits/:id/candidate-batches`、`/api/visits/:id/import-link`、`/api/projects/:id/event-cards`、`/api/projects/:id/export/events.csv` 與 `.../events/summary`，以及 P8 的排程／出勤／巡檢路由。既有 API 行為不變；`POST /api/deployments/:id/import-batches` 與收件匣指派新增可選欄位 `visitId`、`confirmDateMismatch`。
- 權限：讀取與匯出需檢視者以上，寫入維持原本的編輯者／管理員；匯出記入稽核紀錄（`export.event_sheet`）。歸檔鎖定未改動，解除歸檔沿用 `reopen`。
- 舊網址：`/p/:id/d/:dep/files|events|upload`（含 `batch`、`event`、`filter` 參數）與 `/p/:id/batches` 都可開啟（後者進回收管理的歷史批次分頁）；側欄不再有「標記事件」項目，但 `/events` 網址仍可用。
- 其他：`vite.config.ts` 代理目標可用 `API_PROXY_TARGET` 覆寫；`.gitattributes` 讓範例 CSV 保持原行尾。已同步更新發布的 `architecture.html` artifact（舊版 artifact 先前落後於檔案，這次整份與檔案一致）。
- 本機暫存（可清除）：API 埠 3001、vite 埠 5181、資料庫 `ctm_p8_dev`、`%TEMP%/ctm-p8-storage`、`%TEMP%/p9pw.txt`；測試帳號 `p9-test@example.test` 只存在於複本資料庫。

## 尚未驗證與限制

- 全螢幕（受限於瀏覽器窗格）、影片播放與播放器快捷鍵、中文輸入法組字、Esc 逐層關閉的所有組合、解除歸檔流程。
- 深色模式與 390px 版型只抽查，未逐頁；各角色的畫面未逐一登入。
- 真實上傳與收件匣流程（沒有影片檔與掃描器）。
- 事件紀錄表在 Excel 的實際開啟（以 BOM、RFC 4180 解析與公式前綴的自動化測試代替）。
- 統計、地圖、報告頁與匯出頁沒有改成共用同一組篩選元件（偏差 3）。

## 下一個可執行的工作

1. 對開發資料庫 `ctm` 備份後套用遷移，再用真實 SD 卡資料走一次 A01–A04。
2. 補上深色模式、各角色與全螢幕標記的實機驗證；以真實影片驗證播放器快捷鍵與輸入法。
3. 評估是否併入「媒體」與「校時與檔案」、校時預覽列出影響批次，以及統計／地圖／報告／匯出共用篩選與操作列。
4. 清理已無使用的舊樣式與元件（`p7/BatchPicker.vue` 以外的試作頁在正式版穩定後再移除）。
