# 第二輪審核修正接續紀錄

> 2026-12-22 接續工作已結束。最終修正、915 項測試、隔離實機驗收、資料庫遷移與復原，以及各項仍未簽收的情境，統一以 [第二輪修正與驗收紀錄](codex-round2-fixes.md) 為準。以下保留前一段對話的交接歷史。

使用者要求依 [第二輪 Code Review](codex-review-round2.md) 的優先順序、實作方向、回歸測試及實機驗收標準，由 Codex 直接完成修正。所有項目完成後才回報。2026-12-21 使用者要求開新對話接續。

## 工作區

- 專案根目錄 `D:\__CODE_FARM__\自動相機資料管理\app`，分支 `feature/p7-naive-only`，原 HEAD `d1b1ca3`，第二輪審核以 `fb511e5` 為基準。
- 修正程式碼已寫入同一工作區，尚未 commit。新對話須使用同一個 local checkout。先確認 `git status -sb` 和 `git diff`，不可重設或重新套用舊 patch。原有 .claude/ 和 tmp/ 不要清除。
- 延續 Naive UI 單一框架，使用者認可的 P7 外觀。讀 `docs/codex-review-round2.md`、`docs/claude-remediation-plan.md`、`docs/styling.md`。

## 已實作

| 項目 | 修正 |
|---|---|
| 01、02 | 資料庫 groupBy 計算缺件，未核對舊批次保留待辦與明確確認入口。鎖定選取清單，補件只允許原缺件，修復檔指定缺件 ID 並稽核。收件匣將明確確認且已掃描的相同路徑重新併入原批次，保留原項目 ID。未連結巡檢的網頁批次也能原批重試。 |
| 03、04、11、12 | 人工排程版本、巡檢原排程快照、來源歷程與實際到訪日獨立處理。歷史缺快照時需人工確認排程。巡檢草稿接共用離開守衛，響應式 baseline，刪站和新增照片交易鎖。移除首頁 50 趟截斷，指定趟次優先，分頁偏移獨立。 |
| 05、06、14 | 標記目標預先載入再切換，舊事件書籤以授權 API 取得批次，單批書籤開第一待標事件。請求序號及專案、頁面與批次檢查，雙專案深層網址修正。 |
| 07、08、09 | 可疑及相機名稱不符條件跨檔案／事件檢視保留，能回舊操作表格。校時由後端共用套用規則預覽，列各批及檔數，校驗預覽 fingerprint。記住 96 檔或卡的載入量、位置及焦點，原項目移出篩選則定位相鄰。原 Esc 分層功能保留。 |
| 10、13、15 | 監看日期有效狀態，清空分段日期重查。CSV 回應實際列數及 vanished 提示。出勤和候選批次日期篩選、事件卡資料庫彙總。佈設開始／結束時間驗證，無效及半填日期時間禁止送出。 |

新增遷移 `20261222100000_r2_schedule_snapshots` 和 `20261222110000_r2_schedule_version`，已在專用 `ctm_test` 與空白 `ctm_codex_r2_ui` 成功遷移，已 generate Prisma Client。正式庫沒套用。兩個原六案測試已正式加入 `apps/api/test/codex-r2-extra.integration.test.ts`、`codex-r2-import.integration.test.ts`，另加 101 趟、排程版本競爭、實際收件匣掃描/處理重試、校時預覽和無巡檢重試測試。歷史重現 patch 留在 docs/evidence/round2，不要再次套用。

## 已完成驗證

- 第一次六個額外案例全部通過。48 項相關測試只有重送次數的舊斷言失敗，修正後完整 `pnpm test` **913 passed / 0 failed / 0 skipped**（208 core、8 report-view、31 services、182 web、472 API、12 worker）。後續再加 2 個案例。
- 最後擴充的 10 個 API 測試檔合計 **96 passed / 0 failed / 0 skipped**。含兩個額外測試檔、card-completeness、recovery、inbox-process、batches、r2-protection、r4-pagination、trips、event-sheet。最新小修改（finish 端點防止網頁關閉非 WEB/已歸檔批次）在該輪測試開始後才加入，需再跑相關測試。
- `pnpm typecheck`、`pnpm check:css`（含 build）皆成功，入口 gzip 約 144 kB。最後 `git diff --check` 無輸出。需對新對話接手的最終 HEAD 再確認。pg client 併行查詢棄用警告仍存在，但既有測試均過。
- 實機隔離庫 101 趟提醒，首頁顯示 101、另 97；點 5/1 正確選取最舊趟，載入兩頁後核對 101 個不重複的趟次按鈕。填巡檢備註，側欄媒體觸發確認，取消保留文字；儲存最後一站後 1/1，切待匯入無假衝突提示。測試庫新增一張待匯入。
- 舊檔案書籤 SUSPECT 50 → 事件 50 → 回原檔案表格仍可疑 50。事件日期 9/1 後 19，逐段清空後不重整恢復 50。事件匯出全專案摘要 102 事件/103 檔，9/1 後 39 事件/40 檔，逐段清空恢復 102/103 並可下載。下載事件工具逾時，沒有聲稱實際 Excel 開檔成功，既有 API 520 事件/1040 檔解析測試通過。
- 只有事件 ID 的書籤正確開 QA-102 的 SECOND.MOV。只指定 QA-101 批次直接開 QA-0.MOV，能退出。佈設開始時間輸入 29 時儲存 disabled，改 08 恢復 enabled，取消未提交。
- 第二次 UI 隔離環境，雙專案 admin：A /media 103 檔，B /media 0 檔，側欄快速來回切換 A、B，停止在 B 後 0 檔且未見 A 資料或錯誤。回 A 檔案頁載入 96 檔，點開始標記，選單 QA-101/QA-102 和待標數正確；只點了 QA-101，還需按選單底部「開始標記」，進入後退出驗證 96 恢復。工具環境重整/使用者要求新對話，停止舊工具流程。

## 接續優先事項

1. 檢查工作區及最新改動，先確認隔離服務狀態。先前 QA 伺服器端口 3128 及備份驗證程序因環境切換可能已結束，請勿假設仍在跑。可用 `apps/api/test/codex-r2-ui.ts` 建立可重跑的隔離實機驗收。先 build，設定 DATABASE_URL 指向 localhost 專用 `ctm_codex_r2_ui`，執行 `pnpm --filter @ctm/api exec node test/codex-r2-ui.ts`。輸出測試帳號的本次隨機密碼及合成測試 ID。此腳本只允許指定 QA DB，結束時清理資料與暫存影片。停止方式是在 `apps/api/test/codex-r2-ui.stop` 放入 stop，驗證服務退出後刪除 stop 檔。禁止使用正式庫或實體 SD 卡。
2. 第二次瀏覽器驗收優先完成檔案 96 → 開始標記 → 退出恢復，再補事件返回、兩支影片播放、Esc、全螢幕與中文輸入法、角色登入（fixture admin 兩專案、editor、viewer、outsider 為 system admin 且為 B 專案管理員）。再補跨專案延遲/錯誤回應、標記換批失敗留稿。對無法操作的原生全螢幕或 IME 如實記錄限制。此前瀏覽器下載事件等待使工具逾時約 8 分鐘，建議以按鈕成功回饋及 API CSV 實際解析做替代，能安全用 Excel 則補開檔。
3. 隔離環境補完整四站巡檢，網頁匯入與照片新增/移除（上輪第二次審核已實際做四站及 20.2MB 匯入，本次實機已驗最後一站；真實收件匣整合流程自動測試已過）。補測歸檔/解鎖、報告、390px 深淺色及第 31 批/201 檔操作。按 R7 原驗收標準與 15 項矩陣完成或清楚標明受阻。
4. 資料庫備份/還原程序之前已嘗試：環境變數 DATABASE_URL 專用 ctm_codex_r2_ui，`pnpm db:backup --dir tmp/codex-r2-backup --with-thumbnails` 與 `pnpm db:backup:verify --dir tmp/codex-r2-backup`，因舊工具 session 消失未拿到結果，且接手前資料夾未列出檔案。重跑並確認是隔離庫、所有表筆數一致，另核對測試附件與原始影片的復原。舊版 [implementation-review.md](implementation-review.md) 的丟棄 UploadItem 回退建議必須補更正說明，保留新增表，不能丟失逐檔證據。
5. 完成剩餘工作後更新 `docs/roadmap.md` 及本輪完整實作/驗收報告（例如 `docs/codex-round2-fixes.md`），列優先度 01–15、檔案與修正、測試及實機結果、部署/遷移及剩餘限制。完整套件已有 913 通過，後續兩新增測試應使合計 915，對最終版本重跑確認，不將不同輪數相加。維持同分支，保留未追蹤使用者資料。提交依工作區權限與使用者授權處理，勿合併、推送、部署或遷移正式資料庫。
