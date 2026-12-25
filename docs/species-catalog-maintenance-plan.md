# 物種名錄與保育等級維護計畫

## 現況

- 名錄來源：`TaxonCatalog`，由 TaiCOL 匯入（GBIF 補 key）。欄位含 `protectedLevel`（保育 I/II/III）、`iucn`、`isEndemic`、`sourceVersion`。
- 更新指令：`pnpm cli import-taxa [--fetch] [--dry-run]`（邏輯在 `apps/api/src/services/taxa-import.ts`）。
  - 不加 `--fetch`：讀 `data/taxa/taicol-vertebrates.json` 快照，不連網。
  - 加 `--fetch`：重新向 TaiCOL／GBIF 取資料並覆寫快照。
- 專案物種 `Species` 只存 `taicolId`；保育等級顯示時即時從名錄讀取，不另存。
- 名錄移除條目時：有專案使用的保留（`keptInUse`），沒人用的刪除。

## 已知缺口

1. 匯入直接覆寫，沒有歷史：明年更新後重產 2025 年報告，會顯示新的等級。
2. TaiCOL 的 `protected` 欄位可能晚於農業部公告。
3. `rare` 是手動旗標，不隨保育等級連動。
4. 手動新增的物種（`taicolId` 為空）沒有等級，也不會被更新。

## 年度更新流程

也可以在系統設定「物種名錄」分頁做同樣的事（預覽差異 → 套用），見 [species-catalog-admin-ui-plan.md](species-catalog-admin-ui-plan.md)。以下為命令列做法。

保育名錄不一定每年異動：每年檢查一次，有公告才更新；公告修正時加跑。

1. 到農業部「保育類野生動物名錄」公告頁，記下公告日期與文號。
2. `import-taxa --fetch --dry-run` 預覽，不寫入資料庫。
3. 看異動報告（終端機摘要與 `data/taxa/changes-<日期>.csv`）。
4. 對照公告人工核對；與 TaiCOL 不一致時以公告為準（見階段 3 的手動覆寫）。
5. `import-taxa` 正式匯入，`sourceVersion` 註明 TaiCOL 日期與公告文號；快照 JSON 每年留一份。
6. 處理 GBIF 待審清單（`data/taxa/review.csv`）。
7. 更新後檢查：使用中物種的等級、報告頁顯示。

## 實作階段

### 階段 1：等級異動報告與 dry-run — 已完成

- `importSnapshot` 加 `{ dryRun }`，報告多 `changes`（`LEVEL_CHANGED`、`IUCN_CHANGED`、`NAME_CHANGED`、`NEW_PROTECTED`、`REMOVED`、`KEPT_IN_USE`，附 `projectsUsing`）。
- CLI 加 `--dry-run`，輸出摘要與 `changes-<日期>.csv`。
- 整合測試已補。

### 階段 2：等級歷史表 — 待做

- 新增 `TaxonCatalogHistory`：`taicolId`、`protectedLevel`、`iucn`、`effectiveFrom`、`source`（公告文號或 sourceVersion）。
- 匯入時只要等級或 IUCN 有變就寫一筆；首次匯入寫基準紀錄。
- 報告與統計依「報告年度或拍攝期間」取當時有效的等級，而不是只取最新值。
- 需要 Prisma migration，並決定「effectiveFrom」用公告生效日還是匯入日（建議允許匯入時指定公告日）。

### 階段 3：手動覆寫與物種連結 — 待做

- `catalogOverride`：可手動覆寫單一物種的等級，必填原因與公告文號；匯入不會蓋掉覆寫，異動報告中標示「與覆寫不同」。
- 列出沒有 `taicolId` 的手動物種，提供連結到名錄的入口（沿用 `SpeciesLinkEditor`）。

### 階段 4：`rare` 提示與年度提醒 — 待做

- 異動報告中，等級有變且專案使用中的物種，提示「建議重新檢視 `rare`」；不自動改 `rare`（它代表備份影片的決策）。
- 距上次匯入超過 12 個月時，在 CLI 或管理介面提示；或用排程任務每年固定月份提醒。

## 待確認

- 農業部公告與 TaiCOL `protected` 欄位是否一向同步（尚未查證）。
- 歷史表的 `effectiveFrom` 採公告生效日還是匯入日。
- 學名合併或拆分時，沿用 TaiCOL `taxon_id` 對應，不手動改學名。
