# 拆開架構的驗證計畫：公開平台直接讀 pCloud，只有特定機台做匯入

狀態：**計畫，尚未執行任何實驗**（2026-11-29）。這份文件裡所有「pCloud／rclone 會怎樣」的說法都是**假設**，標了「待驗證」，實驗做完再回填結果。

## 1. 目標

- **公開平台**（網站＋API）不存媒體檔，播放與縮圖直接取自 pCloud。
- **匯入機台**（特定一台）才開「收件匣」與 worker（ffmpeg、OCR、備份），媒體寫入 pCloud。
- 兩邊共用同一個 PostgreSQL。

```
公開平台                          匯入機台
  唯讀串流媒體                      INBOX_DIR + worker
  不存媒體檔                        寫入 pCloud（Drive 磁碟）
        \                              /
         共用 PostgreSQL ── 兩邊都要連得到
                  ↕
             pCloud（唯一的媒體存放處）
```

「不佔本機空間」的精確定義（驗收用）：

| 位置 | 允許佔用 |
|---|---|
| 公開平台 | 程式、資料庫、**有上限的**暫存／快取（上限由我們設定並量測）；**媒體檔不落地** |
| 匯入機台 | ffmpeg 暫存（單檔處理期間）＋ pCloud Drive 快取（上限已知） |

## 2. 為什麼值得做、現有程式已具備什麼

- 公開平台只用 `storage.open(key, range)`：[routes.ts:221-232](../apps/api/src/routes.ts)。所以它只需要**唯讀＋Range**的儲存，不需要完整的 `PCloudStorage`。
- worker 對沒有 `localPath` 的儲存已有「下載到暫存再處理」的後備：[runner.ts:118](../apps/worker/src/runner.ts)。
- 儲存鍵只含 id，兩邊對應同一個 pCloud 資料夾（`/CameraTrapStorage/storage/originals/xx/<id>.ext`）。

## 3. 已知會擋住的地方（驗證通過後要改程式）

| # | 問題 | 位置 |
|---|---|---|
| a | 收件匣開關綁在 **API 行程**的 `INBOX_DIR`；公開平台沒設就顯示「功能關閉」，無法指派布設 | [routes-inbox.ts:18](../apps/api/src/routes-inbox.ts) |
| b | 網頁上傳路由永遠註冊：先寫伺服器暫存（單檔最高 2 GB）再 `put` | [app.ts:76](../apps/api/src/app.ts)、[routes-upload.ts](../apps/api/src/routes-upload.ts) |
| c | worker 與 API 都直接連資料庫；匯入機台要能安全連到公開平台的資料庫 | — |
| d | Drive 寫入是非同步：本機看到檔案時，雲端可能還沒收到，公開平台會 404 | roadmap §7 已列「上傳中的檔案是否完整」未驗證 |
| e | 搜尋頁一次 48 張縮圖，每張都走遠端會慢 | [routes.ts](../apps/api/src/routes.ts) `thumb` |

## 4. 實驗總覽與順序

| 實驗 | 問題 | 需要 | 預估 |
|---|---|---|---|
| **E0** | pCloud 方案的下載流量／用途條款允許公開網站串流嗎 | 查文件 | 30 分 |
| **E1** | rclone 能不能不靠我們的 App 授權並唯讀掛載（含兩步驟驗證） | rclone、WinFsp（Windows 掛載用） | 1 小時 |
| **E2** | 掛載後播放、拖曳、冷檔案的表現 | E1 | 1 小時 |
| **E3** | 本機空間用了多少（快取）、能不能設上限 | E1 | 30 分 |
| **E4** | 匯入機台寫入後，多久從另一端讀得到 | E1＋匯入機台 | 1 小時 |
| **E5** | 連續串流時有沒有被限速、斷線 | E1 | 1 小時 |
| **E6** | 資料庫怎麼讓兩邊都連得到 | 決定公開平台放哪裡 | 視選擇 |
| **E7** | （E1 失敗時才做）API 路線：`getfilelink`、公開連結 | OAuth token | 見 §6 |

E0 先做，因為它可能直接決定整條路。E1 失敗才做 E7。

## 5. 各實驗的步驟與判定

### E0　條款與流量（查文件，不執行程式）

查你的 pCloud **方案**與條款：

1. 下載／串流流量是否有月額度？公開連結與 API 是否各有限制？
2. 有沒有速率限制、同時連線數、被視為「濫用」的條件？
3. 把 pCloud 當網站媒體來源是否符合條款？
4. 刪除後可回復的天數（也決定備份策略，見 backup.md）。

**判定**：估算公開平台的月流量（瀏覽版約 3 MB／支；一個標記工作階段看 100 支≈300 MB；原始檔 20–140 MB／支）。流量遠低於額度、條款不禁止，才繼續。
**記錄**：方案名稱、額度數字、條款原文出處（連結）。

#### E0 結果（2026-11-29，只讀了 pCloud 的公開說明頁，**未驗證實際行為**）

來源：[Shared Link Traffic](https://help.pcloud.com/article/shared-link-traffic)（頁面沒有日期）、[Terms of Service](https://help.pcloud.com/article/terms-of-service)（Last Updated: April 4, 2024）、[File Recovery and History](https://help.pcloud.com/article/file-recovery-and-history)（僅搜尋摘要）。

**1. 連結流量額度**（每月，不論月繳、年繳或終身方案都按月重置）

| 方案 | 每月連結流量 |
|---|---|
| Basic（免費） | 50 GB |
| Premium（500 GB） | 1000 GB |
| Premium Plus（2 TB） | 4 TB |
| Ultra（10 TB） | 20 TB |

- **數字有衝突**：搜尋結果的摘要與另一篇說明寫 Premium 500 GB、Premium Plus 2 TB；直接讀到的頁面寫 1000 GB／4 TB。以官方頁面為準，但**請對照你帳號的方案頁**再採用。
- 流量與儲存空間分開計。
- 超額時：連結仍有效，但只有付費帳號能下載，免費使用者會看到超額訊息；擁有者自己的檔案照常可用。可買額外流量。

**你的方案：Family（家用版，終身方案，2 TB、可 5 人共用）。** 官方頁面的流量表**沒有列 Family**。搜尋到的第三方資料互相衝突：一說 2 TB／月，一說 4 TB／月（[Plan Details](https://help.pcloud.com/article/plan-details)、[pCloud for Family](https://pcloud.com/help/pcloud-for-family/what-is-pcloud-for-family) 沒讀全文）。**待確認**：到 pCloud 帳號頁面看自己的連結流量額度。不論是 2 TB 或 4 TB，都遠高於本專案的預估用量（每月數十 GB），所以不影響 E0 判定。

**2. 什麼算「連結流量」**

- 頁面的定義是「別人透過分享連結」下載或串流。
- **擁有者自己用已登入帳號的存取（API、pCloud Drive、rclone）算不算：頁面沒寫。** 唯一相關的一句是超額時「You can continue to access your own files normally」。
- Public folder 是否計入：頁面沒提。（搜尋摘要說會計入，但沒有在官方頁面證實。）
- 這對方案很關鍵：走公開連結（方案 C 的公開連結變體）**一定會吃連結流量**；走已登入帳號的 rclone／API 是否計入，**要實測**（見 E5 新增項）。

**3. 條款**

- 服務條款**沒有**提到：公開提供內容給網站、hotlink、自動化或 API 存取、合理使用上限。
- 有提到：可「Host, backup, and share your content at your direction」；「Traffic limits may apply to download links」；禁止規避儲存上限、干擾服務、轉售服務、多帳號。
- 速率與同時連線限制：[速度限制頁](https://pcdn-www.pcloud.com/help/drive-help-center/what-is-upload-and-download-speed-limit)網址已轉址到說明中心首頁，**沒讀到內容**；連結流量頁也沒有數字。

**4. 刪除後回復**（來自搜尋摘要，未讀全文）

- 付費方案：垃圾桶與 Rewind 回溯 30 天；免費方案 15 天。
- 加購 Extended File History 可延長到 365 天，但**不溯及既往**（30 天前刪的救不回來）。
- 這影響備份策略：誤刪後只有 30 天可救，每月才跑一次的備份節奏要注意。

**E0 判定：有條件通過。**

- 流量**不是**阻礙：公開平台即使一個月串流幾十 GB，遠低於 Premium 級額度，前提是這些流量不是用公開連結計算。
- 條款**沒有明文禁止**，也沒有明文允許「當網站媒體來源」。這是灰色地帶，不是許可。要確定可以，只能問 pCloud 支援。
- 還有兩件事沒有答案，改由實驗回答：**(1)** 已登入帳號的串流是否吃連結流量；**(2)** 有沒有未公開的速率或連線限制。

### E1　rclone 授權與唯讀掛載（待驗證）

目的：確認能繞過「App 一直 pending」。

1. 安裝 rclone；Windows 要掛載還需 WinFsp。以官方文件為準（<https://rclone.org/pcloud/>），下列只是流程輪廓：
2. `rclone config` 建立 `pcloud` 類型的遠端，**client id／secret 留空**（用 rclone 內建的），區域選 US（`api.pcloud.com`）。授權在瀏覽器完成，兩步驟驗證在那裡進行。
3. 驗證：

```powershell
rclone lsd pcloudtest:/                                   # 列得出根目錄
rclone ls pcloudtest:/CameraTrapStorage/storage --max-depth 3   # 看得到既有的 originals/ thumbs/ proxies/
```

4. 唯讀掛載（先確認參數名稱以官方文件為準）：

```powershell
rclone mount pcloudtest:/CameraTrapStorage/storage R: --read-only --vfs-cache-mode off
```

**判定**：
- 通過：授權成功、列得出既有檔案、掛載後 `R:\originals\xx\<id>.mov` 讀得到。
- 失敗：授權被拒、兩步驟驗證走不完、列不出檔案 → 改做 E7。

**記錄**：授權是否需要自己的 App、錯誤代碼、rclone 版本。

#### E1 結果（2026-11-30）：**通過**

環境：Windows 11、rclone 1.76.0、WinFsp 2.2.26323（都用 winget 安裝）。

- **授權不需要我們自己的 App。** `rclone config create pcloudtest pcloud`（沒填 client id／secret）在瀏覽器完成登入與兩步驟驗證，一次成功。設定檔裡只有 `type = pcloud`、`hostname = api.pcloud.com` 與 token，**沒有 client id**，所以用的是 rclone 內建的 App，繞過了一直 pending 的申請。
- `rclone lsd pcloudtest:/` 列得出根目錄；`/CameraTrapStorage/storage` 底下有 `originals`、`proxies`、`thumbs`，5 支原始檔、5 支瀏覽版、5 張縮圖都在。
- 唯讀掛載（`--read-only --vfs-cache-mode off`）成 `R:` 成功，檔案大小正確。
- 讀取的正確性：同一支 19.2 MB 影片，從 `R:` 讀整檔的 SHA-256 與 `P:`（pCloud Drive）**完全相同**；中段 1 MB 的雜湊也相同。
- 粗略速度（只是 E2 的前哨，不是正式量測）：第一次讀 1 MB 約 2.3 秒（含建立連線）；中段 1 MB 約 0.8 秒；整檔 19.2 MB 約 2.7 秒。`P:` 的同一段 1 MB 是 20 ms（本機快取）。

**重要限制**

- 授權用的是**你的帳號 token**，存在 `%APPDATA%\rclone\rclone.conf`。這是有完整讀寫權限的 token（本測試只用了唯讀掛載）。公開平台若採用，要考慮：token 放在公開伺服器上的風險、能否建立只讀的限定範圍。**這點 E1 沒有驗證**。
- 內建 App 是 rclone 專案的，不是我們的；rclone 專案若調整或停用它，會連帶影響我們。
- 兩步驟驗證只在授權當下做一次，之後的存取不再需要。長期使用時 token 是否會失效，**待觀察**。
**安全**：token 存在 rclone 設定檔，不要貼到對話或進版本庫；用完不再需要時到 pCloud 帳號設定撤銷。

### E2　播放與拖曳（待驗證）

用 E1 的掛載點，臨時讓 API 的 `STORAGE_DIR` 指到 `R:`（只在測試環境，**不要動正式 .env**；用另一份 `.env` 或環境變數）。

測項（各做 3 次取中位數）：

| 項目 | 方法 | 記錄 |
|---|---|---|
| 瀏覽版首播 | 開事件頁，量點開到第一個畫面的時間（瀏覽器開發者工具 Network） | 秒 |
| 瀏覽版拖曳 | 播放中拖到中段、尾段 | 秒、有沒有卡死 |
| 原始檔首播／拖曳 | 切到原始檔（按 O） | 秒 |
| 冷檔案 | 先 `rclone` 重啟或換一支沒讀過的 | 秒 |
| 縮圖 | 搜尋頁一次載入 48 張 | 全部載完的時間 |
| 預先載入下一個事件 | 標記後跳下一個 | 秒（現況本機 P: 約 0.4 秒） |

**判定**（初步門檻，跑完可調整）：瀏覽版首播 ≤ 3 秒、拖曳 ≤ 3 秒不卡死；搜尋頁縮圖 ≤ 5 秒。縮圖太慢不代表整條路失敗，改走 §3 的 e（縮圖放資料庫或本機小快取）。
**記錄**：數字與環境（網路頻寬、公開平台所在位置）。

### E3　本機空間（待驗證）

1. 掛載前記錄快取目錄與系統碟可用空間（rclone 快取預設位置以官方文件為準）。
2. 播放 10 支原始檔（共約 500 MB）＋ 100 支瀏覽版。
3. 量快取目錄大小。
4. 設 `--vfs-cache-mode` 與 `--vfs-cache-max-size` 再重複，確認上限有被遵守。
5. 對匯入機台同樣量 **pCloud Drive** 的快取目錄與設定上限（Drive 設定裡找）。

**判定**：公開平台快取可設上限且遵守；匯入機台的 Drive 快取上限已知並小於系統碟可用空間的一半（C: 目前約 27 GB）。
**記錄**：各模式的實際佔用。

### E4　寫入後多久讀得到（待驗證，對應 §3 d）

1. 匯入機台用現行流程匯入 3 個檔案（約 250 MB）。
2. 每 5 秒在公開平台端（`R:` 或 `rclone ls`）檢查新檔是否出現、大小是否等於來源。
3. 同時記錄 worker 把 Media 標成 `READY` 的時間。

**判定**：檔案可見延遲 < `READY` 之前的處理時間，或能量出最大延遲。若 `READY` 早於雲端可見：要在 worker 端等「雲端確認」才設 `READY`，或公開平台讀不到時重試／顯示「同步中」。
**記錄**：延遲分佈、大檔（140 MB）與小檔的差別。

### E5　連續串流（待驗證）

1. 連續播放瀏覽版 30 分鐘（腳本循環請求）。
2. 同時開 3 個瀏覽器分頁各播不同影片。
3. 觀察錯誤（429、5xx、連線重置）、速度是否掉。

**另外（E0 留下的問題）**：實驗前後各記一次 pCloud 帳號頁面顯示的連結流量用量，確認**已登入帳號的串流不會增加它**；若會增加，就要用額度重新估算。

**判定**：無錯誤、速度穩定。有限速 → 回到 E0 的流量結論，評估瀏覽版放資料庫或加本機 LRU 快取。

### E6　資料庫連線方式

決定公開平台放哪裡之後，選一種（**不要把 5432 開到公網**）：

| 方式 | 說明 | 驗證 |
|---|---|---|
| 資料庫放公開平台，匯入機台走 VPN（WireGuard／Tailscale） | worker 連私網位址 | 從匯入機台 `psql` 連得上；斷線後 worker 能自己重連 |
| SSH 通道 | 輕量、設定簡單 | 通道斷掉時行為、自動重連 |
| 資料庫放匯入機台 | 公開平台反過來連回家，不建議 | — |

**判定**：連得上、斷線能復原（worker 的作業有 30 分鐘重排、批次有心跳，理論上可復原，要實測）。

### E7　API 路線（只在 E1 失敗時做）

前提：取得 OAuth token（App 審核通過，或能完成帳號登入）。

1. `pnpm p0:pcloud run`：驗證 `getfilelink` 與 Range、`checksumfile`、`renamefile`（見 [pcloud-setup.md §4](pcloud-setup.md)）。
2. 量 `getfilelink` 回傳連結的有效時間、是否綁 IP、能不能被瀏覽器直接用（302 轉址）。
3. 評估「公開連結」路線：不用 token，但持有連結碼者可讀整個資料夾；只在能接受這個風險時考慮。
4. 回傳 302 的方案要確認：`<video>` 跟隨轉址時 Range 是否保留、轉址後的連結過期時的行為。

## 6. 決策表

| E0 | E1 | E2/E3 | 決定 |
|---|---|---|---|
| 條款允許 | 通過 | 通過 | **採方案 B**（rclone 掛載）；做 §7 的程式調整 |
| 條款允許 | 通過 | 縮圖慢 | 方案 B＋縮圖改放資料庫或本機小快取 |
| 條款允許 | 失敗 | — | 做 E7；等 OAuth 或評估公開連結 |
| 條款禁止／額度太低 | — | — | 公開平台不直接串流 pCloud：改放本機磁碟當快取，或換儲存服務 |
| 允許 | — | — | 若公開平台可以放在匯入機台上：**方案 A**（現況，不用改程式） |

## 7. 驗證通過後要做的程式調整（現在不做）

1. 收件匣顯示改成「API 永遠顯示，掃描由有 `INBOX_DIR` 的 worker 做」；用 `InboxScan` 的最後掃描時間提示「掃描器沒在跑」（§3 a）。
2. 網頁上傳加環境變數開關，公開平台預設關閉（§3 b）。
3. API 的 `STORAGE_DIR` 指到唯讀掛載點；若需要更嚴格，啟動時驗證根目錄存在，避免掛載失敗時 `mkdir` 在本機建出空目錄。
4. worker 在雲端確認檔案可見後才把 Media 設 `READY`（§3 d，視 E4 結果）。
5. 文件：README 與 roadmap 補上拆開部署的設定。

## 8. 記錄表（實驗時填）

| 實驗 | 日期 | 結果（通過／失敗／部分） | 數據 | 備註 |
|---|---|---|---|---|
| E0 | 2026-11-29 | 有條件通過 | Family 方案的連結流量官方頁沒列，第三方說 2 TB 或 4 TB／月（待你在帳號頁面確認） | 條款沒禁止也沒允許；已登入存取是否計流量未寫，轉 E5 |
| E1 | 2026-11-30 | 通過 | 授權不需自有 App；R: 讀取與 P: 的 SHA-256 一致；19 MB 整檔約 2.7 秒 | 公開伺服器上的 token 權限範圍尚未驗證 |
| E2 | | | | |
| E3 | | | | |
| E4 | | | | |
| E5 | | | | |
| E6 | | | | |
| E7 | | | | |

## 9. 不做什麼

- 不動正式的 `.env` 與正式的儲存資料夾；實驗用測試環境變數或另一份設定。
- 不把 token、密碼、驗證碼貼到對話或進版本庫。
- 不為了測試關掉 pCloud 的兩步驟驗證。
