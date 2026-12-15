# 暫時對區網開放（讓其他裝置標記物種）

把這台電腦暫時當 server，同一個區網內的手機、平板、其他電腦用瀏覽器連進來使用。**只適合信任的區網、短時間使用**，不是正式上線的做法（正式上線見 [deployment-plan.md](deployment-plan.md)）。

## 運作方式

- 只對外開 **web 的 5173 port**。API（3000）與 PostgreSQL（5432）維持只聽 `127.0.0.1`，由 web 的 `/api` proxy 轉發。
- `vite.config.ts` 的 `changeOrigin` 必須維持 `false`：API 會比對 Origin 與 Host 來防 CSRF，用區網 IP 連線時兩者一致，所以**不需要設 `ALLOWED_ORIGINS`**。
- 用 `vite preview`（建置後的版本），不用 dev server：沒有 HMR，多人同時使用比較省資源。
- `pnpm serve:lan` 只啟動 **API + web**，**不含 worker**（縮圖、720p 瀏覽版、OCR 要靠 worker，見下面「worker」）。

## 啟動步驟

1. **關掉已經在跑的 `dev:api`、`dev:web`**（`serve:lan` 要用 3000 與 5173；5173 有 `--strictPort`，被佔用會直接報錯，不會偷偷換 port）。**不要關 `dev:worker`**，見下面。
2. 確認資料庫在跑：`docker compose up -d`。
3. 啟動：
   ```powershell
   pnpm serve:lan
   ```
   會先 `pnpm build`，再同時啟動 API 與 web。畫面會印出區網網址，例如 `http://192.168.50.170:5173/`（Wi-Fi 那一行；`vEthernet (WSL…)` 那個是虛擬網卡，區網裝置用不到）。也可以用 `ipconfig` 查 IPv4。
4. 其他裝置用瀏覽器開那個網址，用自己的帳號登入。

停止：在跑 `serve:lan` 的終端機按 Ctrl+C。

## Windows 防火牆

只放行 TCP 5173，而且只限「私人」網路。這台電腦的網路類型要是「私人」，不是「公用」。

```powershell
# 系統管理員 PowerShell
New-NetFirewallRule -DisplayName "ctm-web-5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
```

用完移除：

```powershell
Remove-NetFirewallRule -DisplayName "ctm-web-5173"
```

**不要放行 3000 和 5432。** 資料庫密碼還是範例的 `ctm`。

## 帳號

標記物種需要「編輯者」以上的角色。

```powershell
pnpm cli create-user colleague@example.com 同事           # 會詢問密碼
pnpm cli add-member <projectId> colleague@example.com EDITOR
```

專案 ID 可在布設清單上按「複製 ID」取得。角色與權限見 README 的「專案與成員」。

## worker（縮圖、瀏覽版、OCR）

新匯入的影片需要 worker 才會有縮圖、720p 瀏覽版和畫面燒錄資訊條（OCR）。沒開 worker，作業會一直排隊，檔案仍可播放原始檔，但會顯示「處理中」。

- worker 只跟資料庫溝通，**獨立於 API 和 web**。要換成 `serve:lan` 時，只關 `dev:api`、`dev:web`，讓 `dev:worker`（或 `pnpm worker`）繼續跑就好。
- 順序大致是縮圖 → 瀏覽版 → OCR；大量匯入後 OCR 會排在最後，看到辨識資訊還沒帶入是正常的。
- 看進度：
  ```powershell
  pnpm cli jobs
  ```
- 跑 `serve:lan` 時會先 build，與 worker 同時運作會慢一點，但不會出錯。
- Ctrl+C 會讓 worker 做完手上的作業再結束，平常不要強制砍掉。

## 風險與注意事項

- **沒有 HTTPS**：登入密碼與 session cookie 會在區網裡明文傳輸。`COOKIE_SECURE` 必須維持 `false`（設成 `true` 在 HTTP 下 cookie 不會送出，無法登入）。請只在信任的網路使用，密碼不要跟其他服務共用。
- **管理功能可能暴露給區網**：web proxy 轉發的請求，在 API 看來可能都來自 `127.0.0.1`。「製作報告」是用來源位址是否為本機來限制（`routes-report.ts`），所以區網裝置**有可能也用得到**（尚未實測）。想避開：
  - 在 `.env` 設 `UPLOAD_ENABLED=false`、**不要**設 `INBOX_DIR`、加上 `PUBLIC_MODE=true`（此時報告路由不存在；若 `INBOX_DIR` 有設或上傳沒關，API 與 worker 會拒絕啟動，見 README「匯入功能的權限與公開機台」），或
  - 只把「專案管理員」角色給信任的人。
  - 設定改完要重啟 API（以及 worker）。
- **Wi-Fi 裝置隔離**：路由器若開了「AP／裝置隔離」，其他裝置會連不到這台電腦。
- **IP 可能會變**：DHCP 重新分配後網址就失效；要穩定的話在路由器上綁定這台電腦的 IP。
- **電腦不能睡眠**：使用期間要關掉睡眠，並讓 Docker 的資料庫、API、web（與 worker）都保持開著。
- **用完收尾**：Ctrl+C 停掉 `serve:lan`、移除防火牆規則，再視需要恢復 `dev:api`、`dev:web`。

## 疑難排解

| 現象 | 可能原因 |
|---|---|
| `EADDRINUSE ... 127.0.0.1:3000` | 舊的 `dev:api` 還在跑，先關掉。 |
| `Port 5173 is in use` | 舊的 `dev:web` 或 `vite` 還在跑，先關掉。 |
| 其他裝置連不到 | 防火牆規則沒加、網路類型是「公用」、路由器開了裝置隔離，或 IP 已經變了。 |
| 連得到但登入失敗 | 確認 `COOKIE_SECURE` 是 `false`；帳號是否已用 `create-user` 建立並加入專案。 |
| 影片只有原始檔、沒有縮圖 | worker 沒開，或還在排隊：`pnpm cli jobs`。 |
