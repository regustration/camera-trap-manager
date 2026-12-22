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
| P12 | `58e369f` `f38f857` `54eb1d0` `ee3cdce` `4ec1051` | 事件紀錄表 CSV（API、匯出頁面板）、範例檔、README、architecture.html、product-plan 更新 | API `event-sheet.test.ts` 6 項、`event-sheet.integration.test.ts` 5 項；瀏覽器以資料庫複本下載與核對 | roadmap「P12 驗收紀錄」；`docs/samples/event-sheet-sample.csv` | 見偏差 3 |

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

---

# 本輪交付（複驗修正輪，R0–R7）

依 [claude-remediation-plan.md](claude-remediation-plan.md) 修正 [Codex 審核](codex-review-4e9149d.md) 的 15 項。上方章節保留為上一輪的歷史紀錄，不改寫。

## 本輪摘要

- 分支 `feature/p7-naive-only`；本輪基準 `fb511e5`；HEAD 見下方最後一次 `git log`。**沒有合併、推送、部署**，沒有更動正式資料庫 `ctm`（只用 `ctm_test` 與複本 `ctm_p8_dev`）。工作區只剩刻意不提交的 `.claude/`、`tmp/`。
- **十五項不是全部完成**：01–05、09、10、11、12、13、14 已修；06、07、08、15 只做了其中一部分（見「偏離與未完成」）。下表「狀態」欄沒有把部分完成寫成已通過。
- 測試：`pnpm typecheck` 通過；`pnpm test` core 208、report-view 8、services 31、web 182、api 463、worker 12，共 **904 項全數通過**（基準 855，新增 49）；`pnpm check:css` 通過；`git diff --check fb511e5 HEAD`、`git diff --check`、`git diff --cached --check` 皆無輸出。完整輸出：[final-test.txt](evidence/round2/final-test.txt)、[final-typecheck.txt](evidence/round2/final-typecheck.txt)、[final-check-css.txt](evidence/round2/final-check-css.txt)；R0 基準與修正前失敗：[baseline-test.txt](evidence/round2/baseline-test.txt)、[r0-before-fix.txt](evidence/round2/r0-before-fix.txt)。
- 入口 JS gzip：275.9 kB（上輪 278.5 kB；`vite build` 實測 `index-*.js` 866.7 kB 原始、275.9 kB gzip，未含另載入的 CSS）。
- 瀏覽器：built-in browser，隔離的 QA 堆疊（API 埠 3100、vite 埠 5191、資料庫複本 `ctm_p8_dev`、專案「QA 複驗專案」、帳號為本機測試帳號）。使用者自己的 5173／3000 只讀、沒有操作。

## 逐項交付

| 編號 | 狀態 | 修正提交與主要檔案 | 測試（名稱／結果） | 瀏覽器步驟與實際結果 | 未驗項目 |
|---|---|---|---|---|---|
| 01 部分成功清掉卡片 | 已修 | `3a3da1d` `3c40fe3` `5a63076`；新資料表 `UploadItem`、`visit-link.ts`、`routes-upload.ts`、`UploadPanel.vue` | `review-r0` T01（修正前失敗）、`card-completeness.integration` 12 項、`recovery.integration`：全過 | A02 只傳一個、缺一個：首頁「1 張回收的記憶卡還沒匯入完成（1 張缺件）」；回收管理 → 待匯入顯示「缺件，待補齊 · 還缺 1 個（預計 2 個）」與「補傳缺件」；A01 兩個都到齊，不在待匯入 | 以介面把缺件補齊到完整（工具上傳上限 10 MB，大影片傳不了）；收件匣掃描路徑只有 API 測試 |
| 02 同卡重試與新卡 | 已修 | 同上；`retryBatchId` 顯式重試；`App.vue` 保留巡檢脈絡 | `review-r0` T02、`card-completeness`（日期不符、已歸檔、已完成、競爭連結）、`recovery`：全過 | 從待匯入按「補傳缺件」：上傳頁顯示巡檢備註與 2026-05-10、續傳同一批次、仍是「這張卡還沒完整」。**實測抓到真缺陷**：換佈設時 `watch(panel)` 把巡檢脈絡清掉、上傳成另一個沒連巡檢的批次；已改為只在離開上傳頁時清除並重測 | 「再匯入一批」開新卡的完整畫面流程只有 API 測試 |
| 03 排程更正 | 已修 | `aa51d24`；`routes-trips.ts` PUT 巡檢（`sameCore`、`REVERT`、`FOR UPDATE`） | `review-r0` T03a／T03b、`r2-protection.integration` 12 項：全過 | 未在瀏覽器逐一重現（以 API 測試為準） | 兩個視窗同時儲存、未到達改回已收集的畫面 |
| 04 附件草稿 | 已修 | `2df08a8`；`VisitForm.vue`（草稿基準、遠端衝突橫幅、照片操作綁定巡檢 id） | web `trips.test`（R1 案）；`r2-protection` 的照片案：全過 | 在待處理巡檢 A04 輸入備註、加照片：草稿與照片清單都保留；點另一站出現「放棄未儲存的巡檢內容？」，「繼續編輯」留在 A04 且文字還在，「放棄並離開」切到 A01 且為空 | 過期版本衝突橫幅、兩視窗儲存、移除有照片的站只有 API 測試 |
| 05 離開確認與報告 | 已修 | `640ddf2` `07f5f14`；`lib/leaveGuard.ts`、`TagPanel.vue`、`ReportView.vue`、`App.vue` 路由守衛 | web `leaveGuard.test` 6 項：全過 | 在專注標記頁改「數量」→ 瀏覽器上一頁：只出現一次「還有沒儲存的內容」；按「繼續編輯」後網址還原、輸入的值還在 | 「放棄並離開」後到上一頁、報告頁 → 開始標記、報告文字草稿的瀏覽器操作 |
| 06 舊書籤與標記入口 | **部分** | `07f5f14`；`resolveTaggingTarget`、`focusMode` 需要有批次 | 無專屬自動測試（靠 web 既有測試與實測） | `events?batch=all` 舊書籤：回到儀表板並開啟批次選單（不是沒有退出的死頁）；從選單選批次 → 進入第一個未標記事件；帶 `&event=` 的深層連結開啟指定事件（**實測抓到缺陷**：事件 id 在頁面切到 events 前被消耗掉，已修） | 入口總表（已封存唯讀預覽、載入失敗）、專注模式的 Esc、**標記批次仍與全域 `batchId` 共用**（見偏離 1） |
| 07 單一媒體頁 | **部分** | `c5b0eca`；`Sidebar.vue`、`routes.ts`（`/p/:id/media`，`/search` 仍可開）、`SearchView.vue`、`App.vue` | `routes.test`（media 網址與別名）：全過 | 側欄只剩一個「媒體」（已移除「校時與檔案」）；檔案頁頂端「檔案列表｜以事件顯示」一次點擊切換，布設與批次保留；媒體頁選定布設後有「校時與檔案檢查」按鈕到校時工作區；`/search` 轉為 `/media`、`files?batch=all` 仍可開 | 六格逐一簽收表沒有逐格做；**校時預覽列出影響批次（後端）沒有做**；校時與檔案表格沒有併進同一個元件（見偏離 2） |
| 08 返回原卡片 | 已修（事件模式） | `530ff84`；`SearchView.vue`（保存已載入張數、開啟的卡、捲動位置）、`App.vue` | 無專屬自動測試 | 載入 96 張卡，從第 55 張按「標記」進入標記頁，「退出」與瀏覽器上一頁各測一次：都回到 96 張、第 55 張在可視範圍（距視窗頂 251 px）、焦點在該卡 | 檔案模式、最後一張、排序變動、只看未標記完成該件、重新分組、換專案（相鄰項目提示只寫了程式、未實測） |
| 09 Esc 一次一層 | 已修 | `530ff84`；`EventPreview.vue`（關閉 Naive 預設 Esc，自管監聽，上層有 `dialog[open]` 或全螢幕時不處理） | 無自動測試 | 預覽 → 播放器：第一次 Esc 只關播放器、預覽仍在；第二次關預覽，焦點回到原卡片，網址不變 | 全螢幕、日期彈層、確認框、換批選單各自的 Esc；預覽兩支影片的事件（測試資料每事件一支） |
| 10 匯出摘要一致 | 已修 | `ef54083` `3f74753`；`EventSheetPanel.vue`（條件變更當下作廢、快照）、`routes-event-sheet.ts`（先取事件 id 再分塊讀取） | `event-sheet.integration`＋新增「520 個事件跨 500 筆分塊」：每列一次、檔名總數 1040 不重複、`x-export-events=520`；與卡片總數一致 | 匯出頁把檔名條件改為 `big-201`：變更後 30 ms（300 ms 等待內）按鈕已停用、摘要顯示「計算中…」；之後摘要為「1 個事件、205 個檔案」並重新啟用。日期倒置與未填完的停用邏輯寫在程式中（`dateOrder`），**匯出頁沒有在瀏覽器實際輸入 2/31 驗證**（媒體頁的 2/31 有驗） | 以 CSV 解析器逐列核對範例檔的所有跳號／公式前綴案例由既有測試代替；**實際用試算表開檔沒有做（未使用 Excel，不記為 Excel 已驗）**；並行編輯只以「先取 id」的設計說明、沒有壓力測試；記憶體峰值未量測 |
| 11 歷史保護 | 已修 | `aa51d24` `2df08a8`；`routes-trips.ts` DELETE（版本與狀態檢查）、`routes-manage.ts` DELETE 佈設（`in_use` 409） | `review-r0` T11（修正前 500）、`r2-protection`：全過 | 僅 API 驗證 | 移除站台與刪除佈設的畫面訊息 |
| 12 出勤提醒 | 已修 | `3f74753` `ef54083`；`trip-reminders.ts`、`routes-trips.ts`、`ReminderStrip.vue`、`TripsPanel.vue` | `trip-reminders.test` 6 項（固定時鐘：台北 00:30、逾期、今天、7／8 天、提醒天數、完成後移除、混合時區）：全過 | 首頁出現「2 趟即將到來的出勤」兩行（12/22 · 4 站、1 站未完成）；點「1 站未完成」進回收管理並選中該趟；兩組數字不相加（佈設逾期仍為 4）；首頁待標記 124＝側欄徽章 124＝批次選單「124 件待標記」 | 台北 00:30 的畫面實測（以固定時鐘單元測試代替）；A04 未到達保留 5/1 的畫面；待匯入、待校時的點入數量一致性 |
| 13 歷史末筆與大型事件 | 已修 | `656522e`；`routes-trips.ts`、`routes-recovery.ts`、`routes-event-cards.ts`（卡片只含摘要、新增分頁檔案端點）、`TripsPanel.vue`、`RecoveryList.vue`、`EventPreview.vue` | `r4-pagination.integration` 5 項（第 51 趟、第 31 個候選批次、第 201 個檔案、頁界不重複不遺漏、卡片無逐檔明細、跨專案 404）；`event-cards` 改為用檔案端點：全過 | 205 個檔案的事件：預覽直接開在命中的第 201 個檔案那一頁（「第 201–205 個，共 205 個檔案」），「載入前面的檔案」可往前讀 | 出勤與候選批次的「載入更多」按鈕沒有在畫面上點過（QA 資料沒有 51 趟）；播放第 201 個檔案 |
| 14 工作範圍隔離 | 已修 | `07f5f14`；`lib/latest.ts`（請求票）、`App.vue`（資料只在檔案／事件頁載入、切專案作廢） | web 既有＋`leaveGuard.test`；無專屬競態測試 | 儀表板 → 統計 → 地圖 → 媒體 → 製作報告依序切換（同一個頁面生命期，以 `performance` 資源紀錄計）：對 `/api/deployments/:id/media`、`/events`、`/corrections` 的請求數全為 0；進檔案頁或事件頁才載入 | 慢回應時切專案的實際競態（沒有人為延遲 A 專案的回應） |
| 15 Naive UI 與一致性 | **部分** | `0d6e13b`；`lib/dateModel.ts`、`SearchView`、`EventSheetPanel`、`UploadPanel`、`InboxPanel`、`StatsView`、`MapView` | web 182 全過；`check:css` 通過 | 媒體篩選與匯出欄位改用年／月／日同框的 `DateField` 與 Naive `NSelect`；輸入 2/31 顯示「日期還沒填完，或這一天不存在」並不搜尋，改成 2/10 恢復；390px 淺色的匯出頁 `scrollWidth`＝`clientWidth`＝390 | （後續已遷移：`FormDialog`→NModal、`CardMenu`→NDropdown、`FloatingPanel`→NCard／NModal，見下方「R6 補完」）報告自訂日期、`datetime-local`、上傳／收件匣／統計／地圖的下拉仍是原生；深色與 390px 沒有逐頁抽查 |

## 偏離與未完成（誠實清單）

1. **06**：標記頁的批次仍使用全域 `batchId`，沒有與其他頁完全分離；入口總表中「已封存唯讀預覽」「載入失敗」兩列沒有逐一驗證。
2. **07**：做成「單一側欄入口、檔案／事件一鍵切換（兩個方向都保留範圍）、媒體頁可進校時」，**沒有**把校時工作區併進同一個元件，**沒有**做後端「校時預覽列出影響批次」；六格簽收表沒有做。
3. **08**：只做了事件模式；檔案模式與計畫中的其他情境未驗。
4. **15**：三個共用元件已補完（見下節）；R6 全部遷移完成（見「R6 補完」各節）。
5. 計畫 R7 要求的「各角色（檢視者、編輯者、專案管理員、系統管理員）在瀏覽器逐頁登入」**沒有做**，只做了 API 層的角色檢查（QA 堆疊，`tmp/qa-roles.mjs`）：檢視者與編輯者新增出勤、儲存巡檢、刪除巡檢皆 403，管理員 201／409（版本過期）／409；三者都能讀取與匯出；不存在的專案 404。
6. A01–A04 完整流程：A01、A02 在瀏覽器走過上傳（以小檔案）、缺件、補傳、巡檢草稿；**A03（無資料）與 A04（未到達）沒有走畫面**，以 API 測試為準；沒有以真實 SD 卡資料或真實大影片操作。
7. 未驗：全螢幕、影片播放與播放器快捷鍵、中文輸入法組字、Excel 開檔、深色模式逐頁、解除歸檔流程。

## 資料與相容性（本輪）

- 遷移：**一個**，`20261222090000_r1_upload_items`，只新增資料表 `UploadItem` 與列舉 `UploadItemState`、`ImportState` 不變動既有資料（`partial` 是 API 推導的狀態，不是資料庫列舉）。已套用到 `ctm_test` 與 `ctm_p8_dev`；**未套用到正式庫 `ctm`**。
- 套用：先 `pnpm db:backup`，再 `prisma migrate deploy`。**2026-12-22 更正回退說明**：必須保留 `UploadItem`，其中的選取、缺件及失敗明細是整卡核對的證據。程式回退先在隔離副本演練，必要時使用同時間點的資料庫、附件及原始影像備份還原。第二輪已變更舊批次規則，未有逐檔證據的舊卡列待核對，須人工確認完整才能退出待辦。完整遷移與還原實測見 [第二輪修正與驗收紀錄](codex-round2-fixes.md#資料庫升級及復原)。
- API 變更：`POST .../import-batches` 接受 `files[]`（清單）與 `retryBatchId`；重複開新卡且該巡檢已有批次回 409 `visit_has_batch`；`GET .../schedule` 多一個 `trips` 欄位；`GET .../trips`、`.../candidate-batches` 接受 `limit`／`offset`（回應仍是陣列，總數在 `x-total-count`）；**`GET .../event-cards` 的卡片不再含 `files`、`moreFiles`，改為 `matchedCount`、`firstHitId`**，逐檔資料改由 `GET .../event-cards/:eventId/files`（分頁、可 `focus`）取得；事件紀錄表回應多 `X-Export-Events`、`X-Export-Vanished` 標頭。
- 網址：`/p/:id/media` 為媒體頁；`/p/:id/search` 仍可開並轉為 `/media`。
- 本機暫存（可清除）：API 埠 3100、vite 埠 5191、資料庫 `ctm_p8_dev`（含我加進去的 QA 專案、120 與 205 個事件的測試資料、數趟測試出勤）、scratchpad 內的儲存資料夾。`D:\__CODE_FARM__\自動相機資料管理\.claude\launch.json`（專案資料夾外、原有檔案）我加了 `qa-api`、`qa-web` 兩筆設定。

## 給第二輪審核的提醒

- 有一個提交的訊息過度描述：`107311e` 的訊息說「mark … as needing fixes」，但當時路線圖修改沒有實際套用，只含兩份計畫文件與 r0 測試；路線圖在 `21bb5a1` 補上。
- 瀏覽器操作用的 QA 腳本與修補腳本在 `tmp/`（未提交，只為本機重現）。

## R6 補完：FormDialog、FloatingPanel、CardMenu

- `FormDialog.vue` 改為 NModal 卡片（Esc 與 × 要求關閉、點遮罩不關、焦點陷阱與捲動鎖定由 NModal 處理；開啟後游標移到第一個欄位，關閉後焦點回到原按鈕）。相機、布設、物種三處使用端未改動。
- `CardMenu.vue` 改為 NDropdown（手動觸發、右下對齊；危險項目紅字、停用項目不可點且保留 title；Esc 與點外面關閉，焦點回到按鈕）。
- `FloatingPanel.vue`：窄螢幕（≤1024）為 NModal，寬螢幕為 NCard 浮在按鈕旁；浮動定位仍由 Floating UI（`lib/floating`）負責，因 Naive UI 沒有「以任意按鈕為錨點並跟隨捲動」的元件。`lib/scroll-lock` 仍被 ReportCandidatesPanel、SpeciesCombobox 使用，沒有移除。
- 驗證：`pnpm typecheck`、web 測試 182 項、`pnpm check:css`、`vite build` 通過。瀏覽器（QA 堆疊）：相機卡「⋯」選單顯示複製 ID／編輯／刪除（刪除紅字且停用），Esc 關閉後焦點回到按鈕；「編輯布設」與「新增布設」對話框寬 860px，連續開關 3 次游標都落在第一個欄位、點遮罩不關、取消後焦點回到「新增布設」；「校正時間」在 1024px 為對話框（真實點遮罩與 Esc 都能關、焦點回到按鈕），在 1400px 浮在按鈕旁（Esc、點外面都能關）。
- **入口大小**：換成 NModal／NDropdown／NCard 後入口 JS gzip 一度增為 297.5 kB（+21.6 kB），隨後把 `App.vue` 中用到 Naive UI 的元件（`CorrectionPanel`、`NameMismatchPanel`、`OverlayValuesPanel`、`InboxPanel`、`ManagePanel`、`SegmentedChoice`、`MapView`、`TaggingBar`、`StatsView`、`SpeciesPanel`、`UploadPanel`）改為 `defineAsyncComponent` 按需載入，入口降為 **491.6 kB 原始、164.3 kB gzip**（上輪基準 278.5 kB）。進入對應頁面時才多載一個小檔。
- 按需載入後瀏覽器逐頁確認可開：媒體、地圖、物種清單、統計、校時與檔案、標記工作區（含 TaggingBar 與影片）、批次選單、回收管理、匯出頁、上傳頁、相機與布設。**收件匣頁沒有驗到**：QA 環境沒有啟用收件匣功能（`canInbox` 為假），面板不會顯示。
- 未驗：窄螢幕（390px）下的表單對話框與選單、深色模式、輸入法組字、表單送出後的錯誤畫面。

### R6 補完（二）：報告自訂日期與 datetime-local

- 報告建立表單的「起始日」「結束日」改用 `DateField`；日期只填一半或不存在（例如 2/31）時，建立按鈕停用並顯示「日期還沒填完，或這一天不存在。」
- 新元件 `components/shared/DateTimeField.vue`（日期用 `DateField`＋時／分（／秒）欄位，自動跳欄、上下鍵調整、失焦補零；沒填完或不存在時模型為空字串）。用於布設的開始／結束時間（時分）與校正時間的「實際拍攝時間」（時分秒）。專案內 `type="date"`、`type="datetime-local"` 已無使用（`p7/` 試作頁除外）。
- 驗證：型別、web 測試 182、`check:css`、建置通過。瀏覽器（QA 環境）：報告 2/31 → 建立停用並提示，改 2/10 恢復；布設編輯輸入 2026/07/09 08:30 並儲存，卡片顯示「2026/07/09 08:30」、並重算 205 個檔案時間（**QA 資料庫的 A04 因此有了開始時間**）；校正面板六個欄位可輸入，填完後提示消失。**沒有為 `DateTimeField` 寫元件測試**，也沒按「確認套用」。
- 入口大小：`ReportView` 一併改為按需載入，入口 gzip 為 **144.0 kB**。
- 未驗：390px、深色模式、輸入法、貼上整串日期時間。

### R6 補完（三）：原生下拉

- 新元件 `components/shared/UiSelect.vue`（Naive UI NSelect，字串模型與 `{ value, label, disabled? }` 選項，值不在選項內時顯示提示文字）。以 `defineAsyncComponent` 在各處按需載入。
- 已換：範圍列（布設、批次）、媒體頁星等、統計（布設、指標）、匯出（角色、取樣設計、資料與影像授權）、報告（建立與已建報告的指標、精選影像物種篩選、圖表檢視、加入影像的物種篩選）、相機與布設（相機、誘餌、專案切換）、標記表單（類型、年齡階段）、收件匣（指派布設）。專案內已沒有 `<select>`（`p7/` 試作頁除外）。
- 標記快捷鍵：焦點在下拉上時不再觸發（原生 `select` 本來就被排除，NSelect 是 `div`，已在 `TagPanel` 加判斷）。實測：焦點在「類型」下拉按 h 不會標記；焦點在頁面按 h 會快速標記並跳下一個事件。
- 驗證：型別、web 測試 182、`check:css`、建置通過，入口 gzip 143.5 kB。瀏覽器（QA）：範圍列切換布設／批次與列表同步；統計選 OI 後間隔自動成 60；匯出選 CC0-1.0 後「授權要一起設定」警告出現；相機表單預設相機與誘餌正確；上述快捷鍵測試。**這個測試在 QA 資料庫多了一筆標記。**
- **未驗**：收件匣的指派下拉（QA 沒有收件匣功能）、已建報告內的物種篩選／圖表檢視／變更指標（QA 沒有報告）、加入影像的物種篩選、專案切換下拉（只有一個專案）、深色模式。鍵盤與 390px 見下節。
- 取捨：NSelect 不支援原生 `required`，布設表單的相機因預設選第一台而不會空白；選項值不在清單時顯示「請選擇」。

### R6 補完（四）：下拉的鍵盤操作與 390px 實測

- **鍵盤**（統計頁，真實按鍵）：焦點在下拉按 Enter 開啟、方向鍵移動高亮（全部 → A02）、Enter 選取（統計立即更新為 1 個布設）、選單關閉時方向鍵可開啟、Esc 關閉；Tab 進入下一個控制項、Shift+Tab 回上一個。
- **390px**（淺色）：媒體頁、統計、匯出、新增布設對話框皆無橫向溢位（`scrollWidth` = 390）；下拉選單都落在視窗內（布設 29–289、靠右的星等 236–362），對話框內的選單疊在對話框上方（z-index 2001）；日期與時間欄在同一列。
- **實測抓到的缺陷（已修）**：表單對話框裡的下拉開著時按一次 Esc，**選單與整個對話框一起關掉**（填一半的表單會遺失）。原因是 NModal 與 NSelect 各自監聽 Esc。修正：新增 `lib/layeredEsc.ts`（捕獲階段先記下是否有上層開著），`FormDialog`、`FloatingPanel` 改為自己處理 Esc（`:close-on-esc="false"`），`UiSelect` 自己管選單開關並在 Esc 時攔下按鍵。實測：選單開著按 Esc 只關選單、對話框仍在；再按一次才關對話框。
- **另一個小缺陷（已修）**：`FormDialog` 開啟後的第一個欄位焦點會略過下拉（相機）；選取器已納入 `.n-select`。
- **仍未驗**：日曆彈層開著時按 Esc 的分層（`DateField` 原本就自己攔 Esc，沒有重測）、`FloatingPanel` 寬螢幕模式在日曆開著時的 Esc、中文輸入法、深色模式、390px 的標記頁與報告頁、第一次 Esc 的結果在一次重複測試中出現過不一致（疑為點擊時對話框還沒穩定，之後以事件紀錄確認行為正確，但沒有做自動化測試）。

## 第二輪 Codex 修正交付（2026-12-22）

沿用 feature/p7-naive-only，完成第二輪 15 項程式修正。逐項狀態、檔案、回歸測試、瀏覽器驗收、遷移與回退證據已獨立記錄於 [第二輪修正與驗收紀錄](codex-round2-fixes.md)，並同步更新 [roadmap](roadmap.md#ui-rollout)。完整套件 915 項通過，未部署。R7 部分實機驗收門檻仍依該報告列出的限制保留。
