# 收件匣匯入（本機資料夾版）設計

狀態：**本機資料夾版已實作並實測**（2026-11-29，§12 的 1–6 步；用樣本影片在瀏覽器走完：偵測 → 指派 → 匯入 → 待檢查 → 跳到可疑檔案）　·　設計稿 2026-11-28
實作與設計稿的差異見文末「§14 實作時的調整」。

目的：在 pCloud OAuth App 還沒核准之前，先把「檔案丟進收件匣 → 偵測 → 待指派 → 指派布設 → 處理 → 搬進儲存區」整條流程用**本機資料夾**跑通。
之後換成 pCloud，只換「收件匣來源」與「儲存」兩個實作，偵測、批次狀態、指派、去重、復原這些邏輯不動。

目標流程（和 [roadmap §5 的 Ingest Agent](roadmap.md) 同一件事，細節比 roadmap 多）：

```
使用者把 SD 卡內容複製進  <INBOX_DIR>/{專案}/{SD 卡資料夾}/…
        ↓ 掃描器偵測新檔（只看大小與修改時間，不算雜湊）
        ↓ 建立批次  PENDING_ASSIGN（待指派）
使用者在網頁「收件匣」指派布設
        ↓ 批次  ASSIGNED（排隊）
        ↓ 處理器：算 sha256 + ffprobe → 去重 → 解析時間 → 搬進 originals/xx/{mediaId}.ext → 建立 Media 與縮圖/轉檔作業
        ↓ 全部檔案結束 → 整批重新檢查時間 → REVIEW 或 DONE
```

**不動的東西**：現有的網頁上傳（`routes-upload.ts`）與 CLI 匯入照舊。pCloud 沒通之前它們是唯一能用的路，之後也是備案。

---

## 1. 資料夾約定

```
<INBOX_DIR>/
  <專案名稱>/                 ← 第 1 層：對應到專案
    <任意資料夾>/              ← 第 2 層：一個批次（通常是一張 SD 卡）
      ...任意深度子資料夾.../
        IMG_0001.MP4
  _quarantine/                ← 程式自己建；掃描器永遠略過
    duplicate/<批次 id>/…
    failed/<批次 id>/…
```

- **專案對應**：第 1 層資料夾名稱與專案名稱完全相同（Unicode NFC 正規化、去頭尾空白）。也接受完整的專案 UUID 當資料夾名稱。
  對不到、或對到不只一個專案的資料夾，**整個忽略**並記進警告（見 §6），不猜。
- **批次粒度**：`專案 + 第 2 層資料夾` = 一個批次。直接放在專案資料夾底下的散檔歸為一個「（散檔）」批次。第 2 層以下的子資料夾都算同一批次。
- 只收 `ALLOWED_FILE`（mp4、mov、avi、jpg）。忽略：開頭是 `.` 的檔、`.part` `.tmp` `.crdownload` 結尾、`Thumbs.db`、`desktop.ini`、0 位元組檔。
- **程式從不刪除收件匣裡的檔案。** 重複的與失敗的搬到 `_quarantine/`，其餘成功的搬進儲存區。處理完後收件匣應該是空的，剩下的就是需要人看的。

## 2. 設定（環境變數）

| 變數 | 預設 | 說明 |
|---|---|---|
| `INBOX_DIR` | 未設 | 沒設＝整個功能關閉（worker 不掃描，API 不註冊收件匣路由，回 404）；公開機台不要設，見 [split-architecture.md §7.2](split-architecture.md) |
| `INBOX_SCAN_SEC` | 15 | 掃描間隔 |
| `INBOX_SETTLE_SEC` | 30 | 大小與修改時間連續這麼久沒變，才算複製完成（READY） |
| `INBOX_PROCESS_SEC` | 5 | 處理器沒事做時的輪詢間隔 |
| `INBOX_CHUNK` | 20 | 處理器一次處理幾個檔案 |
| `INBOX_CLAIM_TIMEOUT_MIN` | 30 | 處理中批次多久沒心跳就視為當機（和作業的 30 分鐘一致） |
| `PCLOUD_CACHE_DIR` | 未設 | **匯入反壓**（設計稿之後加的，見 [split-architecture.md §7.1-6](split-architecture.md)）：收件匣與儲存區在 pCloud Drive 上時，設成 Drive 的快取資料夾，處理器會在「還沒上傳完的量」過大時暫停領取新檔案。沒設＝不啟用 |
| `INBOX_PAUSE_ABOVE_GB` | 64 | 估計的待上傳量達到這個值就暫停領取新檔案；降到 90% 以下繼續 |
| `PCLOUD_CACHE_BASELINE_GB` | 6 | 快取資料夾平常就有的量（待上傳量 ＝ 快取大小 − 這個值） |
| `INBOX_PAUSE_CHECK_SEC` | 30 | 量測快取資料夾的間隔 |

啟動時檢查 `INBOX_DIR` 與 `STORAGE_DIR` 是否在同一個磁碟（`stat().dev`）。不同磁碟時搬移會退化成「複製 → 比對大小 → 刪除來源」，慢很多且多佔一份空間，要在 log 警告。

## 3. 介面：收件匣來源

偵測與處理邏輯只認這個介面，不認「本機」或「pCloud」。

```ts
interface InboxEntry {
  ref: string;       // 穩定識別。本機＝相對路徑；pCloud＝fileid
  relPath: string;   // 相對 INBOX 根目錄，用 / 分隔
  sizeBytes: number;
  mtimeMs: number;   // 檔案修改時間（時間檢查的三個時鐘之一，必須是原始檔的）
}

interface InboxSource {
  readonly kind: "LOCAL" | "PCLOUD";
  scan(): AsyncIterable<InboxEntry>;
  /** 給 hash / ffprobe 一個真實路徑。本機就地使用；pCloud 下載到暫存。 */
  withLocalFile<T>(e: InboxEntry, fn: (path: string) => Promise<T>): Promise<T>;
  /** 搬到隔離區。成功後來源不再有這個檔。 */
  quarantine(e: InboxEntry, reason: "duplicate" | "failed", batchId: string): Promise<void>;
}
```

「搬進儲存區」另外放在 `adopt.ts`，因為它同時牽涉來源與儲存兩邊：

```ts
adopt(source, storage, entry, key): Promise<void>   // 成功後：儲存區有 key，來源沒有這個檔
restore(source, storage, entry, key): Promise<void> // adopt 的反向，復原用
```

| 來源 + 儲存 | adopt | restore |
|---|---|---|
| 本機 + 本機，同磁碟 | `rename`（原子、不佔額外空間、保留修改時間） | `rename` 回去 |
| 本機 + 本機，不同磁碟 | 複製 → 比對大小 → 刪來源 | 同理反向 |
| pCloud + pCloud（之後） | `renamefile`（同帳號只改路徑，不重新上傳） | `renamefile` 回去 |

`LocalInbox` 與之後的 `PCloudInbox` 共用同一組**契約測試**（§11），確保行為一致。

## 4. 資料模型變更（一個 migration）

```prisma
enum BatchStatus {
  UPLOADING
  PENDING_ASSIGN   // 新：收件匣偵測到，等人指派布設
  ASSIGNED         // 新：已指派，排隊等處理器
  PROCESSING
  REVIEW
  DONE
}

model ImportBatch {
  // 既有欄位…
  uploadedById String?   @db.Uuid   // 改成可為空：收件匣批次偵測時不知道是誰放的
  projectId    String?   @db.Uuid   // 新：指派前沒有布設，權限要靠這個判斷
  inboxFolder  String?              // 新：第 2 層資料夾名稱（顯示用；also 批次歸屬鍵）
  assignedById String?   @db.Uuid
  assignedAt   DateTime?
  heartbeatAt  DateTime?            // 處理器每處理完一組就更新；過期視為當機
  inboxFiles   InboxFile[]
}

enum InboxFileState {
  SEEN        // 看到了，還在確認是否複製完
  READY       // 大小與修改時間穩定，可處理（批次未指派前不會被處理）
  RUNNING     // 處理器已領走（mediaId 已預先配發）
  IMPORTED
  DUPLICATE
  FAILED
  IGNORED     // 掃描時消失（使用者自己刪了或搬走）
}

model InboxFile {
  id            String         @id @default(uuid(7)) @db.Uuid
  batchId       String         @db.Uuid
  source        String                      // LOCAL | PCLOUD
  ref           String
  relPath       String
  sizeBytes     BigInt
  mtime         DateTime
  state         InboxFileState @default(SEEN)
  firstSeenAt   DateTime       @default(now())
  lastChangedAt DateTime       @default(now())  // 大小或修改時間最後一次變動
  mediaId       String?        @db.Uuid          // RUNNING 時預先配發，復原靠它
  error         String?
  batch         ImportBatch    @relation(fields: [batchId], references: [id], onDelete: Cascade)

  @@index([batchId, state])
  @@index([source, ref])
}
```

- **不用資料庫唯一約束擋重複**：同一路徑成功匯入後，使用者可能再丟同名同大小的檔案進來（SD 卡檔名本來就會重複）。唯一索引會讓這種檔案永遠卡在收件匣、沒有任何記錄。
  改成：掃描時「找同一個 `(source, ref)` 的非結束狀態資料列」，找不到就新增；並用 PostgreSQL advisory lock 保證同一時間只有一個掃描器在跑。
- `onDelete: Cascade`：[routes-manage.ts:207](../apps/api/src/routes-manage.ts) 刪布設時會 `importBatch.deleteMany`，沒有 cascade 會被外鍵擋住。
- 不新增 `Media` 的欄位。指派前檔案只存在 `InboxFile`，**`Media.deploymentId` 維持必填**。這是刻意的：待指派的檔案不該出現在任何統計、搜尋、匯出裡。

### 要一起修的既有程式（不修會出錯）

| 位置 | 問題 |
|---|---|
| [routes-dashboard.ts:196](../apps/api/src/routes-dashboard.ts) | `b.uploadedBy.name` — `uploadedBy` 變可為空後會丟例外。改成 `b.uploadedBy?.name ?? b.assignedBy…` 或顯示「收件匣」 |
| [routes-dashboard.ts:133](../apps/api/src/routes-dashboard.ts) | 以 `deployment.projectId` 篩批次，指派前的批次沒有布設所以看不到。改成 `OR projectId` |
| [routes-upload.ts:64](../apps/api/src/routes-upload.ts) | `loadBatch` 的 `projectId` 只從 `deployment` 取。改成 `batch.projectId ?? batch.deployment?.projectId`，否則收件匣批次的權限判斷會一律當成非成員 |
| [import.ts:72](../packages/services/src/import.ts) | 帶 `batchId` 時 `fileCount: { increment }`。收件匣批次的 `fileCount` 由掃描器維護，要加選項 `countFiles: false` 避免重複計算 |
| [import.ts:38](../packages/services/src/import.ts) | `ImportResult.duplicates` / `failed` 只有檔名字串，對不回 `InboxFile`。要多帶 `path`（或 `ref`） |

## 5. 批次狀態機

```
PENDING_ASSIGN ──指派──▶ ASSIGNED ──處理器領走──▶ PROCESSING ──全部結束──▶ REVIEW / DONE
      │                      ▲                          │
      │ 檔案全部消失          └──── 心跳過期（當機）─────┘
      ▼
   （刪除空批次）
```

- **指派之後才進來的檔案，一律進新的批次。** 批次歸屬鍵是 `(source, projectId, inboxFolder)` 且 `status = PENDING_ASSIGN`；找不到這樣的批次就新建。
  這樣已指派的批次檔案集合不會再變，處理器判斷「全部結束」不會被後來的檔案推遲。
- 「全部結束」＝批次底下沒有 `SEEN` / `READY` / `RUNNING`。此時呼叫既有的 `finishBatch`（整批重新檢查時間、重新分組事件、設 `REVIEW` 或 `DONE`）。
- 狀態轉換都用條件式更新（`updateMany where status = …`，看 `count`），不先讀後寫，避免兩個 worker 或兩次點擊互相踩。

## 6. 掃描器（偵測）

每 `INBOX_SCAN_SEC` 一輪；`pg_try_advisory_lock` 拿不到就跳過這一輪。

1. 走訪 `source.scan()`，套用 §1 的忽略規則，用第 1 層解析專案。
2. 對每個檔案找同 `(source, ref)` 的非結束資料列：
   - 沒有 → 新增 `SEEN`，掛到對應批次（沒有就建 `PENDING_ASSIGN` 批次）。
   - 有，但大小或修改時間變了 → 更新，`lastChangedAt = now`，狀態回 `SEEN`（還在複製）。
   - 有，沒變，`SEEN` 且 `now - lastChangedAt ≥ INBOX_SETTLE_SEC` → `READY`。
3. 非結束資料列這輪沒看到、且不是 `RUNNING` → `IGNORED`（`error = "disappeared"`）。
4. 更新每個批次的 `fileCount`；`PENDING_ASSIGN` 批次若已沒有任何非 `IGNORED` 的檔案 → 刪除批次。
5. 回傳 `warnings`：對不到專案的資料夾、對到多個專案的資料夾、被忽略的檔案類型數量。

**不在掃描時算雜湊。** 600 支約 20–140 MB 的影片，掃描時算雜湊會讓每輪都讀一遍。雜湊留到處理器（指派之後）才算。

純邏輯抽成 `classifyEntry(entry, row, now, settleSec)`，不碰檔案系統與資料庫，單元測試直接餵。

## 7. 指派 API 與畫面

```
GET  /api/projects/:id/inbox              -> 待指派與處理中的批次（專案管理員）
POST /api/import-batches/:id/assign       -> { deploymentId }（專案管理員）
```

`GET` 每個批次回傳：資料夾名稱、狀態、檔案數、總大小、檔案修改時間範圍、「還有 N 個檔案複製中」（`SEEN` 的數量）、處理進度（`IMPORTED + DUPLICATE + FAILED` / 總數）、掃描器的 `warnings`。

`POST assign` 的檢查（任何一項不過都不改資料）：

1. 批次存在且使用者是 `batch.projectId` 的專案管理員（`IMPORT_MIN_ROLE`）；非成員 404、編輯者與檢視者 403（沿用 [authz.ts](../apps/api/src/auth/authz.ts)）。
2. **`deployment.projectId === batch.projectId`**。不檢查的話，編輯者可以把檔案塞進別的專案的布設。
3. 條件式 `updateMany where status = PENDING_ASSIGN`，`count !== 1` 回 409（別人剛指派過了）。
4. 寫稽核紀錄 `import.assign`（誰、哪個批次、哪個布設）。

指派時允許還有 `SEEN` 的檔案：處理器只處理 `READY`，其餘等它們穩定。

**網頁「收件匣」頁**：每個待指派批次一張卡片，下拉選相機 → 布設（只列該專案的布設）；布設的起訖時間包含該批次檔案修改時間範圍的排前面並標「時間吻合」——這只是提示，不自動選。
處理中的批次顯示進度條，REVIEW 的連到既有的「檔案」分頁、套「可疑」篩選。

## 8. 處理器

每 `INBOX_PROCESS_SEC` 輪詢；領取用 `FOR UPDATE SKIP LOCKED`（和作業佇列同一招），所以可以多個 worker 並行。

```
領取一個 ASSIGNED 批次 → PROCESSING，heartbeatAt = now
loop:
  取最多 INBOX_CHUNK 個 READY 檔案
  對每個：state = RUNNING，預先配發 mediaId（寫進資料庫）
  importFiles({ finalize: false, countFiles: false, mediaIds, adopt })   // 見下
  依結果更新每個 InboxFile：IMPORTED / DUPLICATE / FAILED
  重複 → source.quarantine("duplicate")；失敗 → source.quarantine("failed")，原因寫進 error
  heartbeatAt = now
  沒有 READY 了：
    還有 SEEN → 等下一輪（檔案還在複製）
    沒有 SEEN/READY/RUNNING → finishBatch()
```

### 對 `importFiles` 的改動（向下相容）

| 新選項 | 作用 |
|---|---|
| `mediaIds?: Record<path, string>` | 用預先配發的 id，而不是 `newMediaId()` |
| `store?: (a, key) => Promise<void>` | 取代寫死的 `storage.put(a.path, key)`；收件匣傳入 `adopt` |
| `countFiles?: boolean`（預設 true） | false 時不增加 `fileCount` |
| `ImportResult` 多帶 `path` | 對回 `InboxFile` |

網頁上傳與 CLI 不傳這些選項，行為不變。

**順序與補償**：維持現在「先放進儲存區、再建 `Media`、建失敗就補償」的結構，只是「放進儲存區」從複製變成 `adopt`（搬移），補償從 `storage.remove(key)` 變成 `restore`（搬回收件匣）。
這樣之後換 pCloud 的 `renamefile`，補償路徑已經被測試過。

**修改時間**：搬移（`rename`）不改檔案的修改時間，且 hash / ffprobe 在搬移**之前**、就地讀原檔，所以 `fileMtime` 是使用者複製進來時帶的值。

### 當機復原

處理器啟動時、以及領取批次前，先對「`PROCESSING` 且 `heartbeatAt` 超過 `INBOX_CLAIM_TIMEOUT_MIN`」的批次做復原：批次回 `ASSIGNED`，批次內每個 `RUNNING` 檔案依下表處理（`M` ＝預先配發的 mediaId，`key` ＝ `originalKey(M, ext)`）：

| 來源檔還在 | 儲存區有 key | 有 `Media M` | 處理 |
|---|---|---|---|
| 是 | 否 | 否 | 還沒搬 → 回 `READY`，重跑 |
| 是 | 是 | 否 | 跨磁碟複製到一半 → 刪掉儲存區的 key，回 `READY` |
| 否 | 是 | 否 | 搬了但沒建 `Media` → `restore` 搬回收件匣，回 `READY` |
| 否 | 否 | 否 | 檔案在處理中被人移走 → `FAILED`（`error = "missing"`） |
| 任何 | 任何 | 是 | `Media` 與作業是同一個交易建立的 → `IMPORTED`（來源若還在，視為殘留，`quarantine("duplicate")`） |

「`restore` 搬回去」比「從儲存區重讀補建 `Media`」簡單得多，只多一次搬移，不需要新的匯入路徑。

## 9. 程式放哪裡

**現況阻礙**：`importFiles`、`finishBatch`、`recomputeDeploymentTimes`、`rebuildEvents` 都在 `apps/api/src/services/`，而 worker 沒有依賴 api（[package.json](../apps/worker/package.json) 只依賴 core、db）。
這幾個檔案只 import `@ctm/core` 與 `@ctm/db`（`time.ts`、`events.ts` 已確認），所以可以乾淨地抽出去。

建議：**步驟 1 先把 `services/{import,time,events}.ts` 抽成新套件 `packages/services`**（api 與 worker 都依賴它），純搬移、不改行為、測試原樣全過，獨立一個 commit。之後的收件匣程式放在：

```
packages/core/src/inbox.ts            classifyEntry、路徑解析、忽略規則、ALLOWED_FILE、safeName（純邏輯）
packages/services/src/inbox/
  source.ts                           InboxSource 介面
  local-inbox.ts                      LocalInbox
  adopt.ts                            adopt / restore
  scanner.ts                          掃描器
  processor.ts                        處理器 + 當機復原
apps/worker/src/main.ts               多啟動兩個迴圈：scanner、processor（INBOX_DIR 有設才啟動）
apps/api/src/routes-inbox.ts          GET inbox、POST assign
apps/web/src/components/upload/InboxPanel.vue
apps/api/src/cli.ts                   pnpm cli inbox status（印出批次、檔案狀態、warnings）
```

另一個選項是把迴圈直接放進 API 行程，可以省掉步驟 1。不建議：長時間的雜湊與搬移不該和處理 HTTP 的行程綁在一起，而且 roadmap 本來就把偵測放在 worker。

## 10. 換成 pCloud 時要換的東西

| 這份設計 | 換成 pCloud |
|---|---|
| `LocalInbox.scan` | 第一次 `listfolder?recursive=1`，之後用 `diff` 游標；游標存資料庫，worker 重啟後才能接著跑。`ref` ＝ fileid |
| `withLocalFile`（就地） | 取連結後串流下載到暫存，用完刪除 |
| `adopt` / `restore` / `quarantine` | `renamefile`（同帳號內只改路徑） |
| `LocalStorage` | `PCloudStorage`（`open` 要支援 Range、需要 key → fileid 的對應） |
| 掃描器、處理器、狀態機、指派 API、畫面 | **不變** |

**pCloud 上線前必須先驗證的兩件事**（現在都是推測，roadmap §7 也列為未驗證）：

1. 透過 pCloud Drive 與網頁上傳進來的檔案，中繼資料裡的 `modified` 是不是**原始檔的修改時間**。時間檢查用到三個時鐘（容器時間、檔案修改時間、檔名日期），修改時間若被改成「上傳當下」，會讓所有檔案出現「檔案時間不符」的提醒，甚至誤判「離其他檔案太遠」。
2. 檔案是否在上傳完成之前就出現在 `listfolder` / `diff`（決定 `INBOX_SETTLE_SEC` 能不能縮短）。

## 11. 測試計畫

**純邏輯（`packages/core`，不需資料庫）**
- 路徑解析：專案資料夾、第 2 層、散檔、NFC 正規化、UUID 資料夾名。
- 忽略規則：開頭 `.`、`.part`、`Thumbs.db`、不支援的副檔名、0 位元組。
- `classifyEntry`：新檔、大小變動、修改時間變動、穩定後轉 READY、剛好等於門檻。

**契約測試 `inboxSourceContract(factory)`**：`scan` 能列出子資料夾、複製中的檔案大小會增長、`quarantine` 後 `scan` 看不到、`adopt` 後修改時間不變、`restore` 能還原。`LocalInbox` 先通過；`PCloudInbox`（含假的 pCloud client）之後共用。

**整合測試（`apps/api`，Postgres `ctm_test`）**
- 掃描：建立批次；重複掃描不產生重複資料列；檔案增長時維持 `SEEN`；檔案消失 → `IGNORED`；空批次被刪；指派之後進來的檔案進新批次；同路徑同大小再丟一次仍能被偵測。
- 指派：檢視者 403、非成員 404、別的專案的布設被拒、重複指派 409、稽核紀錄有寫。
- 處理器（用樣本影片，缺樣本時略過，和既有測試一致）：成功匯入並建立三個作業、`fileMtime` 保留、重複檔進 `_quarantine/duplicate`、壞檔進 `_quarantine/failed` 且不影響其他檔案、最後 `finishBatch` 設 `REVIEW` 或 `DONE`。
- 當機復原：§8 表格的每一列各一個測試（直接在資料庫與檔案系統造出那個狀態）。
- 既有行為不退步：網頁上傳測試、dashboard 測試（`uploadedBy` 為空的批次不丟例外）、刪布設測試（有 `InboxFile` 時能刪）。

## 12. 實作順序

每一步結束時 `pnpm typecheck` 與 `pnpm test` 都要過，可以獨立 commit。

1. 抽出 `packages/services`（純搬移）。
2. Migration（§4）＋修既有程式的可空欄位問題（§4 末表前三列）。
3. `LocalInbox` ＋ 掃描器 ＋ `pnpm cli inbox status`（這時就能看到「偵測 → 待指派」）。
4. 指派 API。
5. 處理器 ＋ `adopt` / `restore` ＋ `importFiles` 選項 ＋ 當機復原。
6. 網頁「收件匣」頁。
7. 更新 README 與 roadmap。

做到第 5 步，整條流程在命令列加 API 就能用；第 6 步是畫面。

## 13. 待決定（**皆已照預設實作**，2026-11-29）

| # | 問題 | 預設（照這個做，除非你要改） |
|---|---|---|
| 1 | 批次粒度 | 專案 + 第 2 層資料夾（一張 SD 卡一批）。同一批次不能拆給不同布設；要拆，請使用者分成不同資料夾 |
| 2 | 專案資料夾怎麼對應 | 名稱完全相同，或使用專案 UUID；對不到或有歧義就忽略並警告 |
| 3 | 重複、失敗的檔案 | 搬到 `_quarantine/`，不刪除 |
| 4 | 「忽略這個批次」按鈕 | v1 不做。不要的檔案請直接從資料夾移走，掃描器會標 `IGNORED` 並刪除空批次 |
| 5 | 處理器放哪 | worker（需要先做步驟 1 抽套件） |
| 6 | 檔案一直不穩定（大小一直在變）怎麼辦 | v1 一直等；`inbox status` 會列出卡住超過 1 小時的檔案，由人處理 |

## 14. 實作時的調整（2026-11-29）

照設計實作，下列幾處和上面的文字不同，以這裡為準：

| 項目 | 設計稿 | 實際 |
|---|---|---|
| 掃描結果的警告 | §7 說 `GET inbox` 回傳警告，但沒說存在哪 | 新增資料表 `InboxScan`（每個來源一列：最後掃描時間、耗時、檔案數、警告）。順便讓網頁能判斷「掃描器很久沒跑，worker 可能沒開」 |
| `InboxSource` | scan / withLocalFile / quarantine | 多了 `exists(entry)`（當機復原要問「來源檔還在嗎」）與選用的 `localPath(entry)`（本機來源讓 `adopt` 用改名） |
| 散檔批次 | 顯示為「（散檔）」 | 資料庫存 `inboxFolder = null`，由畫面顯示「（散檔）」，避免和真的叫這個名字的資料夾撞在一起 |
| 掃描器的鎖 | `pg_try_advisory_lock` | 改用交易內的 `pg_try_advisory_xact_lock`：連線池下 session 鎖可能在別條連線上解不開；走訪資料夾在交易**外**先做完，交易只做資料庫寫入。找批次時對批次列 `FOR UPDATE`，避免「指派」按鈕剛好在查詢與新增檔案之間生效 |
| 領取批次 | 領取 `ASSIGNED` 批次 | 只領「有 `READY` 檔案」或「已沒有 `SEEN/READY/RUNNING`（只差收尾）」的批次，否則只剩複製中檔案的批次會每 5 秒領了又放 |
| `importFiles` | `mediaIds`、`store`、`countFiles`、結果帶 `path` | 另加 `unstore`（補償用 `restore` 而不是 `storage.remove`），以及 `outcomes`（每個輸入路徑一筆 IMPORTED / DUPLICATE / FAILED，原本的 `imported` `duplicates` `failed` 不變） |
| 使用者刪除 | — | `ImportBatch.uploadedById` 改成可為空後，外鍵變成 `ON DELETE SET NULL`（原本是擋住）。目前沒有刪除使用者的功能（只有停用），所以沒有影響 |
| 刪除專案 | — | 專案刪除時，它尚未指派的收件匣批次一起刪除（`ImportBatch.projectId` 外鍵 `CASCADE`） |
| 網頁 | 卡片、下拉、進度條 | 另有：掃描警告清單、「worker 可能沒開」提示、REVIEW 的批次可一鍵跳到該布設的「可疑」篩選 |

**在 pCloud Drive 上實測（2026-11-29）**：`INBOX_DIR` 與 `STORAGE_DIR` 都設在 `P:\CameraTrapStorage`，3 個檔案 257 MB 偵測 → 指派 → 搬進儲存區約 3 秒，修改時間保留，worker 沒有出現不同磁碟警告。§10 列的兩個「pCloud 上線前要驗證」項目中，第 1 項（修改時間）在「從本機複製進 Drive」時已確認（用 pCloud 網頁上傳的檔案沒測）；第 2 項（上傳中的檔案是否看起來完整）仍未驗證，靠 `INBOX_SETTLE_SEC` 擋。

**還沒做**：`InboxFile` 的「失敗後重試」（目前失敗的檔案進 `_quarantine/failed`，由人處理後重新丟進收件匣）、pCloud 版的 `InboxSource`、掃描間隔以外的即時偵測（檔案系統事件）。
