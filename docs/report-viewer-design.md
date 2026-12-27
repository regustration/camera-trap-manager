# 報告網站設計稿：pCloud 靜態 viewer + 公開唯讀 API + markdown 報告

狀態（2026-12-21）：**P1–P6 已實作，並已在本機用真實資料驗證（§13）；viewer 已部署到 pCloud Public Folder，但它讀的是 `http://localhost:3000`，公開 API 尚未對外。** 取代原本的 Notion 發佈流程，**Notion 已於 2026-12-20 移除**。使用者 2026-12-20 決定走 **API 版**（報告之間要彼此隔離）。§2 是用真實 pCloud 帳號與使用者自己的 Chrome 量到的結果。

## 1. 目標與結論

目標：報告在 APP 內編輯、儲存；讀者用一個網址打開圖表豐富的網頁；內容是 markdown（由報告文字與圖表清單自動產生，APP 介面不提供手動編輯 markdown），圖表由快照資料即時畫。

- **viewer**：一支靜態網頁（HTML + 打包好的 JS），放在 pCloud Public Folder。它只負責顯示，**不含任何報告內容**。
- **資料**：viewer 依網址上的 token 呼叫公開平台的 `GET /public/reports/:token`，取得 `ReportPayload`（含 markdown、統計快照、精選媒體清單）。
- **編輯**：只在本機 APP。按「發佈」才會把當時的內容凍結成公開版本，編輯中的草稿不會外流。
- 公開平台與本機共用同一個資料庫（[split-architecture.md](split-architecture.md) E6 已決定：雲端資料庫＋Tailscale），所以公開端點讀得到報告，不需要另外推送資料。

為什麼不是把 JSON 放 pCloud：pCloud 公開資料夾的**目錄可被列出**（§2），拿到任一檔案的網址就能列出同資料夾所有檔案，報告無法彼此隔離。API 驗 token，且不提供列舉，才能隔離。

## 2. 驗證結果（2026-12-20）

測試檔放在 `P:\Public Folder\_viewer-test\`。

| 項目 | 結果 |
|---|---|
| `.html` 以網頁渲染（非下載） | **成功**：`Content-Type: text/html`，無 `Content-Disposition` |
| 頁面內 `<script type="module">` | 成功 |
| 頁面讀同目錄 JSON | 成功（同源），中文正常 |
| JSON 的 CORS 標頭 | pCloud **不回** `Access-Control-Allow-Origin`，所以資料不能放 pCloud 讓別的來源讀（這裡不影響，資料在 API） |
| 更新檔案後多久生效 | 約 20–35 秒（部署新版 viewer 時要知道） |
| 目錄列表 | **可被列出**：`https://filedn.com/<code>/` 與子目錄都回傳檔名、大小、修改時間。`<code>` 是整個 Public Folder 的唯一祕密 |
| 從 `https://filedn.com` 頁面呼叫 `http://localhost:3000/health`（使用者的 Chrome） | **Chrome 跳出「本地網路存取」權限提示**；允許後請求仍失敗，因為 API 目前沒回 CORS 標頭。預期行為，見 §8 |
| 同一個呼叫，Claude 內建瀏覽器 | 直接失敗，沒有提示（不代表一般 Chrome） |

對設計的影響：

1. 靜態 viewer 放 pCloud 可行。
2. **Public Folder 只放 viewer。** 目錄雖可列出，但裡面只有公開程式碼，沒有任何報告。`CameraTrapStorage` 這個資料夾**要移出 Public Folder**。
3. 從 pCloud 頁面打 localhost 的路徑是通的（有提示、允許後只差 CORS），但**只有你自己的瀏覽器能用**，給別人看必須是公開平台的網址。

## 3. 架構

**2026-12-22 起（已實作）：** 公開端點改由 Cloudflare Worker 提供，不需要公開平台或雲端資料庫。下面第二張圖是原先的規劃，保留作為紀錄；§7 的網址格式與回應仍然適用。

```
本機 APP（編輯、預覽、發佈、撤銷）──寫入／刪除──▶ R2 ctm-reports（私有）
                                                        ▲ 只讀
pCloud Public Folder …/report/index.html#<token> ──▶ Cloudflare Worker（apps/report-api）
   精選原始檔「下載」→ pCloud 公開連結
```

原先的規劃：

```
本機 APP（編輯、預覽、發佈）                    公開平台（PUBLIC_MODE，唯讀）
┌─────────────────────────────┐   共用資料庫    ┌──────────────────────────────┐
│ 報告編輯頁（文字、圖表、精選）│ ◀────────────▶ │ GET /public/reports/:token    │
│ 預覽 = 同一份 viewer 元件    │  (Tailscale)   │ GET /public/reports/:token/   │
│ 發佈：凍結 payload、發 token │                │       thumb/:n  （縮圖，取自DB）│
└─────────────────────────────┘                └───────────────▲──────────────┘
                                                               │ fetch（CORS）
pCloud Public Folder  …/report/index.html#<token>  ────────────┘
   viewer.js 解析 markdown、畫圖表、顯示精選媒體
   精選原始檔「下載」→ pCloud 公開連結（既有 ReportItem.shareUrl，各自獨立代碼）
```

- token 放在網址的 **`#` 後面**（fragment）。fragment 不會送到 pCloud 的伺服器，所以 pCloud 的存取紀錄看不到 token；token 只會出現在對公開平台的請求裡。
- API 位址不從網址讀。viewer 旁放一個 `config.json`（同源、部署時才改）：`{ "apiBase": "https://<公開平台>" }`。**開發用例外**：`?api=` 只在值是 `localhost`／`127.0.0.1` 時才接受。這避免別人用 `?api=` 把 viewer 當成跳板去顯示他們自己的內容。
- 開發階段公開平台還沒部署時，用 Cloudflare Tunnel 或 Tailscale Funnel 暫代，只要換 `config.json`。

## 4. 資料格式 `ReportPayload`

viewer 唯一的輸入，由 `packages/core` 的函式**逐欄位白名單產生**，不是把 `Report` 整筆輸出。

```ts
interface ReportPayload {
  v: 1;                       // 格式版本；viewer 不認得就顯示「請重新整理」
  rev: number;                // 每次發佈 +1
  title: string;
  projectName: string;
  period: { from: string | null; to: string | null };  // YYYY-MM-DD
  publishedAt: string;        // ISO
  metric: "RAI" | "OI";
  markdown: string;           // 自訂 markdown（§5）
  stats: PublicStats;         // 快照的可公開子集
  items: Array<{
    id: string;               // 報告內短代號（m1、m2…），供 ::media 引用，不是 media UUID
    species: string | null;
    type: "VIDEO" | "PHOTO";
    takenAt: string;
    hasThumb: boolean;        // true → viewer 讀 /thumb/<序號>
    downloadUrl: string | null; // 既有 ReportItem.shareUrl
    sizeBytes: number;
  }>;
}
```

`PublicStats` 取自 `Report.snapshot`（`ProjectStats`），**排除**點位座標、相機序號、檔案路徑、使用者資料。理由：瀕危物種位置不能因為連結外流而公開。白名單寫在 `packages/core`，單元測試保證「快照含座標 → payload 序列化後不得出現」。圖表只用到 `cameraName` 與 `locationName`，所以點位只保留這兩個名稱，`id` 改成報告內序號（`d1`、`d2`…），座標一律 `null`，時區不輸出。曾做過「匿名點位」選項，因為不直觀，已移除。

**發佈即凍結**：發佈時把 payload 存進 `Report.publicPayload`（Json），公開端點只讀這份，不即時組裝。編輯草稿不影響公開頁，按「發佈更新」才 `rev + 1` 並覆蓋。

## 5. 自訂 markdown

基礎是 CommonMark（標題、段落、清單、表格、連結、圖片、粗斜體）。擴充一種語法：**行首的 directive**，一行一個，語法固定、易剖析：

```
::chart{key=species}
::chart{key=monthly metric=OI}
::table{key=speciesTable limit=10}
::media{species="台灣獼猴" max=3}
::media{id=m3}
::note{type=warn}
文字…
::end
```

行內用 `:stat{key=cameraDays}` 插入快照數字。

- **`::chart`**：`key` 取自現有 `REPORT_CHART_KEYS`。圖表由 `packages/core/src/report-charts.ts` 的純函式產生 SVG，**viewer 與 APP 預覽共用同一份**，所見即所得。
- **`::table`**：viewer 端可排序的表格（Notion 做不到的互動）。
- **`::media`**：依物種或 id 列精選媒體（縮圖 + 下載連結）；影片不在頁面內播放（延續現行決策）。
- **`:stat`**：句子中插入快照數字，統計更新時文字不用手改。
- **未知 directive**：viewer 顯示灰色提示框，不會整頁壞掉；編輯器儲存時就警告。
- **安全**：markdown 內的原始 HTML 一律當純文字；連結只允許 `http(s):`、`mailto:`；SVG 只由 viewer 自己用字串產生（經 `escapeXml`），不接受報告內容提供的 SVG；不經 `innerHTML` 接收使用者文字。
- **剖析器**：用 `markdown-it`（關閉 html）加自訂 block rule；viewer.js 預估 < 150 KB。
- **遷移**：`Report.bodyText`（純文字、段落以空行分隔）本身就是合法 markdown，但**不沿用此欄位**（實作時改變決定）：當時 Notion 發佈還用 `bodyText` 組頁面。改為新欄位 `Report.bodyMd`：`null` 時由 `buildReportMarkdown(bodyText, chartKeys)` 現場產生草稿，第一次在「報告網站」分頁編輯後才存入。`bodyText` 仍是統計產生的草稿文字，供「文字」分頁與「整份預覽」使用。
- **讀者的圖表互動**：物種、相機點位、圖型（長條／折線／表格）與熱圖橫軸（時段／月份／點位）可在頁面上選，不儲存。`stats.cube`（物種×點位×月×時的獨立偵測次數，以索引表示，無 id 與座標）讓瀏覽器重算；舊快照沒有 cube 時只提供物種篩選等項目。
- **窄螢幕**：容器寬度小於 760px 時，圖表以實際寬度重畫（`drawAt`），文字維持原尺寸；熱圖保有最小寬度並橫向捲動，標題、物種名稱與圖例固定不動（SVG 的 `data-stick`）。放大視窗仍用完整寬度。
- **區塊排版**：`bodyMd` 為 null 時，頁面分成區塊：文字（摘要與重點發現）、每張圖表或統計表、精選影像。`Report.layout`（`{order, hidden}`）記錄「整份預覽」調整的順序與隱藏的文字／影像區塊；移除圖表等同在「圖表」分頁取消勾選。預設順序是「調查概況」在最上面（頁首不另放數字卡片），其後是文字、其他圖表、精選影像。payload 格式不變。
- **物種分群與標籤**：統計快照記錄類群（哺乳類／鳥類／其他）與保育等級（取自 TaxonCatalog）；圖表與物種表依類群分段，以 I／II／III 與「外」標示。舊快照沒有這些欄位，需「更新統計」才會出現。

## 6. 發佈流程

```
編輯者在 APP 編輯 markdown → 即時預覽（本機 viewer 元件直接吃 payload 物件）
   │
   ▼ 專案管理員按「發佈到報告網站」（列出：將公開的文字、圖表、縮圖、原始檔下載連結）
   │   ① 每個精選原始檔建立 pCloud 公開連結（既有流程，已完成的跳過）
   │   ② 產生 ReportPayload（白名單）→ 存 Report.publicPayload；縮圖本來就在資料庫
   │   ③ 第一次發佈：產生 token（128 位元隨機，base64url 22 字元）→ Report.publicToken
   │   ④ publicRev += 1，publicPublishedAt = now
   ▼
報告網址 = <REPORT_VIEWER_URL>#<token>，APP 顯示並可複製

更新：改完按「發佈更新」→ 重做 ② ④，網址不變；公開端點有 60 秒快取，所以最多約 1 分鐘後生效
撤銷：POST /api/reports/:id/viewer/unpublish → publicToken、publicPayload 清空 → 端點立即回 404（快取最多 60 秒）
換網址：POST /api/reports/:id/viewer/rotate → 舊網址立即失效
```

- Notion 發佈已移除（2026-12-20）；報告是否公開只看 `publicToken`／`publicRev`。舊的 `status`、`error`、`publishedAt`、`notionPageId`、`notionUrl`、`anonymizeSites`、`ReportItem.notionUploadId` 欄位與 `ReportStatus` 已於 2026-12-21 以 migration 移除。
- 本機的編輯路由維持「只在本機」（`PUBLIC_MODE` 下不存在）。
- 資料庫新增（migration `20261220120000_report_viewer`，全部可為空或有預設值，向後相容）：`bodyMd`、`anonymizeSites`、`publicToken`（唯一）、`publicRev`、`publicPayload`、`publicMediaIds`（縮圖路由用，與 payload 的 items 同序）、`publicPublishedAt`。token 不可由 `Report.id` 推得（id 是 UUIDv7，含時間）。

## 7. 公開端點（在公開平台）

新檔 `apps/api/src/routes-public-report.ts`，**只**註冊在公開平台，與本機編輯路由互補，不放進 `routes-report.ts`。

| 路由 | 行為 |
|---|---|
| `GET /public/reports/:token` | 回 `Report.publicPayload`；token 不存在、已撤銷、格式不符一律 `404 { error: "not_found" }`（不區分原因） |
| `GET /public/reports/:token/thumb/:n` | 回精選第 n 張縮圖（資料庫），`Cache-Control: public, max-age=300` |

- 不需登入；**不提供列舉**（沒有「列出所有報告」）；token 以固定時間比較（資料庫唯一索引查詢即可，128 位元不可暴力猜）。
- **CORS**：`Access-Control-Allow-Origin: https://filedn.com`（不用 `*`，也不允許帶憑證）。注意 `filedn.com` 其他人的頁面也會被放行，所以這個端點必須是「任何拿到 token 的人都能讀」的資料，這與前面的設計一致。
- **開發用**：本機 API 在 `NODE_ENV!=production` 時另外回 `Access-Control-Allow-Private-Network: true` 並對預檢請求回應，供「pCloud 頁面打 localhost」測試（待驗證 Chrome 是否需要）。
- 速率限制（依 IP）、`ETag`、`Cache-Control: public, max-age=60`、回應不帶 `Set-Cookie`。
- `PUBLIC_MODE` 的啟動保險不變；新增路由不讀、不寫任何本機檔案。

## 8. 開發與測試

| 階段 | viewer 從哪來 | 資料從哪來 |
|---|---|---|
| 日常開發 | `vite dev`（localhost） | 本機 API（同機，viewer 加 `?api=http://localhost:3000`） |
| APP 預覽 | APP 內元件 | 記憶體中的 payload，不經網路 |
| 驗證部署 | pCloud 公開網址 | 公開平台或隧道網址（`config.json`） |
| 測 pCloud→localhost | pCloud 頁面 | 本機 API，Chrome 需按允許；要有 CORS 與 Private-Network 標頭（§7） |

2026-12-20 實測：Chrome 會跳出本地網路存取提示，API 沒回 CORS 所以失敗，與預期相符。Safari 可能直接擋，開發用 Chrome 或 Firefox。

## 9. viewer

- 位置：新套件 `apps/report-viewer`（Vite），輸出 `index.html`、`viewer.js`、`config.json`。圖表與型別從 `@ctm/core` 匯入，APP 預覽也 import 同一個渲染函式。
- 功能：單欄、手機可讀、可列印；圖表 SVG 內嵌，表格可排序，圖表可放大。樣式見 §9.1。
- 錯誤狀態：404（報告不存在或已撤銷）、網路失敗、格式版本過新，各有明確訊息，不顯示空白頁。
- `<meta name="robots" content="noindex">`；不載入任何外部 CDN 腳本或字型（pCloud 不能設 CSP，自己控制來源最穩）；連結一律 `rel="noopener noreferrer"`。
- 部署：把三個檔案放到 `P:\Public Folder\report\`（pCloud Drive 寫檔即上傳），生效約 20–35 秒。新增腳本 `pnpm report:deploy-viewer`（比對雜湊，不同才覆蓋）。

### 9.1 樣式：仿 Claude artifact 預設

依 artifact 設計指引（2026-12-20 讀取）做**實用型文件**，不是行銷頁：有清楚的字級階層與間距，不做大型 hero，不做裝飾。

**Token**：`index.html` 的 `<style>` 開頭是 `:root` 區塊，4–6 個命名色彩 token、兩個字型 token，並用一行註解寫下版面構想。其餘規則只引用 token。

```css
:root {
  /* 版面：單欄閱讀寬度，圖表與表格可比文字寬；摘要在前、細節在後 */
  --bg: #f7f9f8;  --surface: #ffffff;  --ink: #1f2933;  --muted: #5f6b76;
  --line: #e1e7e4; --accent: #2a6f52;  --hot: #d9822b;
  --font-display: "Noto Serif TC", "Songti TC", "PMingLiU", serif;
  --font-body: "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif;
}
```

- **色彩**：沿用現有圖表的綠（`--accent`）與琥珀（`--hot`，只標最高值），中性色略偏綠。語意色（良好、警告、嚴重）與 accent 分開，外來種標記用警告色。
- **深淺色**：淺色完整定義在最前面的 `:root`；`@media (prefers-color-scheme: dark)` 以 `:root:not([data-theme="light"])` 保護後重新定義 token；再為 `:root[data-theme="dark"]` 定義一次，並設 `color-scheme: dark`。深色不是單純反相，要重新檢查對比與 accent。`body` 的背景明確取自 token。
- **字型**：標題用襯線（display）、內文用無襯線（body），標題 `text-wrap: balance`；數字欄位 `font-variant-numeric: tabular-nums`。**與 artifact 預設不同處**：不連 Google Fonts，只用上列系統字型堆疊（含繁中後備）。理由：pCloud 不能設 CSP，不載入第三方資源可避免讀者的請求外流到字型服務，也能離線列印。
- **版面**：文字欄最大約 `42rem`（中文約 38–40 字一行，等同「約 65 字元」的原則）；圖表與表格區塊可到 `56rem`。左右留白至少 16px；兄弟區塊用 flex／grid 加 `gap`，不靠個別 margin。手機寬度（約 400px）排成單欄。圖片 `max-width: 100%`；寬表格、圖表各自 `overflow-x: auto`，頁面本身不橫向捲動。
- **資訊層次**：摘要在前（大數字區塊只用在「調查概況」，因為那些數字就是重點），細節在後。狀態用形狀與數字一起表達（外來種標籤、評星），不只靠顏色。
- **載入即完整**：所有內容載入後就可見，不做捲動才出現；不用 `100vh` 的開場區塊；動畫只能是可略過的細節，並遵守 `prefers-reduced-motion`。鍵盤焦點要有可見樣式。
- **避免的樣子**：奶油底配襯線與赤陶色、近黑底配螢光綠、紫藍漸層、emoji 當章節符號、全部置中、每處都同一種圓角卡片。
- **文案**：站在讀者那一邊，用主動語態，錯誤訊息說明發生什麼事與怎麼辦（例如「找不到這份報告，連結可能已被撤銷」）。
- **`<title>`**：用報告標題（句首大寫的名詞片語，不加破折號解釋）。
- **圖表換色**（實作）：`report-charts.ts` 的圖表顏色是寫死的十六進位。新增 `themedChartSvg(svg)`，把主要色（文字、格線、座標軸、卡片底、長條、強調色）換成 `var(--chart-ink,#1f2933)` 這種「CSS 變數＋原色後備」，viewer 的樣式表在深色模式重新定義變數。白字、熱度圖色階與多系列折線色不換。編輯頁預覽用原本的 SVG，不受影響；卡片底原為純白 `#ffffff`，改成 `#fefefe` 才能和圖內的白字、白點區分。

## 10. 風險與未驗證

- **公開平台是否已部署**：沒有的話只能用隧道，連結穩定性取決於隧道。這是 API 版的前提。
- **Public Folder 內容公開**：`CameraTrapStorage` 必須先移出。viewer 目錄的檔案任何人都能列出與下載，這沒問題（公開程式碼），但**不能放其他東西**。
- **`<code>` 變動**：重建 Public Folder 會讓網址前綴改變，`REPORT_VIEWER_URL` 要同步，舊連結失效。
- **pCloud 流量**：只有 viewer（< 200 KB）經過 pCloud，風險很低；縮圖與資料走公開平台的流量，要算進雲端費用（單張縮圖小）。
- **Chrome LNA 在允許後的行為**：尚未在有 CORS 的情況下重測，P5 驗證。
- **markdown 剖析器與 directive** 的相容性、viewer 打包大小：P2 實測。
- **token 外流**：持有網址就能看，這是分享連結的本質；用 `rotate-token` 與 `unpublish` 控制。要更嚴格（密碼、到期日）是日後的事，欄位可加在 `Report` 上。
- 凍結 payload 會讓公開頁的統計不會隨資料庫更新；這是刻意的，使用者可「發佈更新」。

## 11. 實施階段（全部完成 2026-12-20）

1. **P1 payload 與 markdown 規格**（`packages/core`）：`report-markdown.ts`、`report-public.ts`、`report-browser.ts`（瀏覽器可載入的子集，匯入路徑 `@ctm/core/report`）。
2. **P2 viewer**：`packages/report-view`（渲染函式與樣式，viewer 與 APP 預覽共用）、`apps/report-viewer`（Vite，輸出 index.html、viewer.js、viewer.css、config.json，約 130 KB）。圖表換色用 `themedChartSvg`（見 §9.1 實作註記）。
3. **P3 APP 編輯頁**：「整份預覽」分頁用 `packages/report-view` 畫出與公開網站相同的頁面，頁面底部有固定的發佈列（發佈網站／發佈更新、網址、更換網址、撤下）；標題在頁籤上方。圖表的滑鼠提示與深色主題在編輯頁的「圖表」分頁與預覽都一樣。API 仍接受自訂 markdown（`PUT /api/reports/:id/viewer`），但介面沒有編輯入口，也沒有「隱藏點位名稱」這類選項。
4. **P4 資料庫與端點**：`routes-report-viewer.ts`（本機）、`routes-public-report.ts`（公開）。
5. **P5 部署與驗證**：`pnpm report:deploy-viewer`；驗證結果見 §13。
6. **P6 文件**：本文、[deployment-plan.md](deployment-plan.md) §3.3、`architecture.html` 與已發佈的 artifact 已更新。

### 設定

| 變數 | 用途 |
|---|---|
| `REPORT_VIEWER_URL` | viewer 的公開網址（例如 `https://filedn.com/<code>/report/index.html`）；APP 發佈後顯示 `<此網址>#<token>` |
| `REPORT_VIEWER_ORIGINS` | 允許讀 `/public/reports/*` 的網頁來源，逗號分隔，預設 `https://filedn.com` |
| `REPORT_VIEWER_ALLOW_LOCALHOST` | `true` 時也允許 localhost／127.0.0.1 的網頁（在本機試 viewer 用；公開平台不要開） |
| `REPORT_PUBLIC_DIR`、`REPORT_API_BASE` | 只給部署指令用：viewer 要放的資料夾（例如 `P:\Public Folder\report`）與它讀取的公開 API 位址 |

部署 viewer：`REPORT_PUBLIC_DIR="P:\Public Folder\report" REPORT_API_BASE=https://<公開平台> pnpm report:deploy-viewer`。只寫入 viewer 的四個檔案，內容沒變的不覆蓋；pCloud 約半分鐘後生效。

## 13. 驗證記錄（2026-12-20，本機）

- **自動測試**：core 207、report-view 7、API 381（含新增 `report-viewer.integration.test.ts` 17 項）、web 等其餘套件全部通過；所有套件型別檢查與 `pnpm check:css` 通過。
- **用現有資料建立報告**：用開發資料庫的「峨眉-宗凡果園」（428 個檔案、9 個物種、12 個精選影片）建立一份報告並發佈。原始檔的下載連結用占位網址，**沒有為你的原始影片建立真實的 pCloud 公開連結**。
- **本機 viewer → 本機 API**：Vite 開發伺服器（5174）讀本機 API，深色、淺色、手機寬度（400px）都正常；圖表隨主題換色；縮圖顯示；物種表可排序；找不到報告時顯示說明。
- **APP 編輯器**（2026-12-20 當時的版本，含手動編輯 markdown 的面板，之後已拿掉）：故意打錯圖表名稱時錯誤清單與發佈按鈕停用的行為仍由 API 測試保證（發佈前會檢查內容）。
- **pCloud 上的 viewer → localhost API（你的 Chrome）**：viewer 部署在 `P:\Public Folder\report`，從 `https://filedn.com/…/report/index.html#<token>` 讀 `http://localhost:3000` 的資料，整份報告（圖表、物種表、影像、提示框）正確顯示。靜態檔的 Content-Type 都正確。
- **公開資料檢查**：實際回應中找不到座標、時區與資料庫編號（這個資料集的點位沒有座標；座標不外洩由單元測試與 API 測試用有座標的資料保證）。
- **清理**：驗證用報告、暫時使用者與暫時伺服器都已移除；viewer 仍留在 Public Folder，`config.json` 指向 `http://localhost:3000`，部署到公開平台時要重新執行部署指令。

### 還沒做
- 公開 API 尚未對外，viewer 目前只能由你的電腦讀到資料。viewer 在 2026-12-21 重新部署過（含圖表提示與深色熱度圖）。
- `CameraTrapStorage` 仍在 Public Folder 內（§10），需你自己移出。
- 沒有用真實 pCloud 帳號走過「發佈時建立下載連結」與「撤下時撤銷連結」（測試用的是假的提供者）。
- 手機實機、列印預覽沒看（瀏覽器模擬手機寬度已看）。
