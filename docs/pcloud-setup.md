# pCloud 開發者 App 申請與 P0 驗證

> **狀態（2026-12-10 更新）：OAuth App 已核准並在使用，但只用於「製作報告」的公開連結。** 應用程式存取類型是 Specific folder only（沙盒 `P:\Applications\camera-trap-manager\`），`STORAGE_DIR` 因此放在沙盒內，`PCLOUD_STORAGE_PATH=/storage`；取得 token：`pnpm p0:pcloud auth`（redirect 為 `http://localhost:8765/callback`）。儲存與匯入仍走 pCloud Drive（`P:`），不呼叫 API；API 版 `PCloudStorage`（worker／API 跑在沒有 Drive 的機器上）仍未做。以下為 2026-11-30 的舊記錄：OAuth App 申請當時一直 pending，兩步驟驗證的帳號用帳號密碼登入 API 也行不通（§2b 有完整記錄）。公開機台的讀取方式另有評估，見 [split-architecture.md](split-architecture.md)（rclone 唯讀掛載、第二帳號唯讀分享）。

以下步驟依 pCloud 官方文件（https://docs.pcloud.com/）整理；介面文字可能略有出入，以實際畫面為準。

## 1. 前提

- 用你要存放影片的 pCloud 帳號登入（**US 區域**，API 主機 `api.pcloud.com`）。
- 確認容量：本專案估計每月新增 50–60 GB（見 sample-analysis.md）。

## 2. 註冊 App

1. 開啟 **https://docs.pcloud.com/my_apps/**（My applications）。
   - 這個網站要**另外登入**（和 my.pcloud.com 的登入狀態不共用）。未登入時主內容是空白的，
     頁面會彈出 Sign in 視窗；若沒彈出，點右上角 **Log in**。可用 Email、Apple 或 Google 登入。
   - 視窗沒出現或一直空白：關閉廣告/隱私擴充功能，或換一個瀏覽器再試。
2. 點 **New app**，填：
   - **App name**：例如 `camera-trap-manager`
   - **Description**：自行填寫
   - **Redirect URIs**：新增 `http://localhost:8765/callback`
     （P0 腳本會在本機 8765 埠接收授權碼；正式部署時再加上網站的 callback 網址）
3. 儲存後，App 詳細頁會顯示 **App key**（= `client_id`）與 **App secret**（= `client_secret`）。
   - App secret 等同密碼：只放在 `.env`，不要提交、不要貼到聊天室。

### 目前狀態（2026-11-29）

- My Apps 網頁先前壞掉（2026-11 實測：已登入或無痕皆空白/打不開登入），**現在已修好**，App 也**已申請**。
- 但 App 的狀態**一直是 pending**，還沒有 App key／secret，所以第 3 節以後都還不能做。
- 不知道審核要多久、也不知道卡在哪。pending 超過預期時，向 pCloud 支援詢問進度。

### 不用 API 的替代：pCloud Drive（2026-11-29 起使用中）

電腦上的 pCloud Drive（`P:`）已登入，兩步驟驗證在那裡完成過。把 `.env` 的 `INBOX_DIR`、`STORAGE_DIR` 設在 `P:` 底下，程式就把它當一般資料夾用，**完全不需要 API token**，檔案實際存在 pCloud。實測：複製與同磁碟搬移即時完成、修改時間保留、讀取與 SHA-256 一致；完整匯入與網站串流播放都成功。限制與未驗證項目見 [roadmap.md §7](roadmap.md)。這條路不取代下面的 OAuth（那是 API 版 `PCloudStorage` 的前提），但在 App 核准前不必等。

## 2b. 備案：帳號密碼登入（**對有兩步驟驗證的帳號行不通**）

不建立 App，直接用帳號密碼換取 token：

```powershell
pnpm p0:pcloud auth-password
```

- 在終端機輸入 email 與密碼（不會顯示、不寫入檔案或紀錄），只儲存取得的 `auth` token。官方文件有這個方法：`userinfo` 加 `getauth=1`、`username`、`password`（<https://docs.pcloud.com/methods/intro/authentication.html>）。**沒開兩步驟驗證的帳號應該可用**（未實測）。正式部署仍建議改用 OAuth App（可個別撤銷、不綁個人密碼）。
- 成功時直接跳到第 4 節。

### 2026-11-29 實測：帳號有兩步驟驗證時失敗（兩輪）

| 做法 | 結果 |
|---|---|
| `/userinfo` 帶帳號密碼 | 回 `1022 Please provide 'code'`；pCloud **沒有寄簡訊，已登入裝置也沒收到通知**；帶**復原碼**重送仍回 `1022` |
| 改打 `/login`（依第三方專案 techdiscoveryapps/pcloud-ugreen-nas）；文件沒寫的必填參數：`deviceid`（隨機 UUID，存在已 gitignore 的 `packages/pcloud/.pcloud-device.json`）、`os`（送 `4`，意義不明，可用 `PCLOUD_OS` 覆寫） | 回 `2297 Two factor authentication required`（欄位 `result, userid, tfatype, token, hasdevices, error`；`tfatype` 是 `1`）；**簡訊與裝置通知仍然沒有出現**，所以中止，沒有輸入任何碼 |

官方方法清單、錯誤頁與官方 SDK **都沒有**兩步驟驗證的方法或參數，也沒有 `2297`、`hasdevices` 與回應裡 `token` 的說明；rclone 論壇也有人在 2026 年 4 月遇到同一個 `1022`，沒有說明原因。推測是要用回應的 `token` 再呼叫另一個方法才會寄碼，但**沒有任何依據**，不要憑空猜方法名稱去打真實帳號。`PCLOUD_LOGIN_METHOD=userinfo` 可退回只打 `/userinfo` 的舊行為。

### 若要繼續

1. 等 OAuth App 核准（主要路線，不需要驗證碼）。
2. 問 pCloud 支援：App 為什麼一直 pending；API 帳號密碼登入有開兩步驟驗證時，驗證碼用哪個參數、要先呼叫哪個方法讓系統寄碼。
3. 先用無痕視窗在 my.pcloud.com 登入，確認 pCloud 現在寄不寄碼；再用瀏覽器開發者工具看網頁登入實際送的請求**參數名稱**（只記名稱，不要外流密碼、驗證碼、token）。
4. **不要關掉兩步驟驗證來測試，也不要再用復原碼試參數**（每組只能用一次；剩幾組可到帳號安全設定查看）。

## 3. 填入設定並授權

```powershell
cd D:\__CODE_FARM__\自動相機資料管理\app
notepad .env
```

填入：

```
PCLOUD_API_HOST=api.pcloud.com
PCLOUD_CLIENT_ID=<App key>
PCLOUD_CLIENT_SECRET=<App secret>
```

```powershell
pnpm p0:pcloud auth
```

終端機會印出授權網址 → 用瀏覽器開啟並同意 → 腳本收到授權碼後，
把 access token 存到 `packages/pcloud/.pcloud-token.json`（已被 .gitignore 排除）。

> 若授權後出現 EU 相關錯誤（`result: 2000/2012` 之類），代表帳號在歐洲區，
> 把 `PCLOUD_API_HOST` 改為 `eapi.pcloud.com` 再重跑。

## 4. 跑 P0 驗證

```powershell
pnpm p0:pcloud run
```

會用 `tmp/bushnell-07090001.MOV`（約 20 MB）依序驗證：
userinfo、建立資料夾、串流上傳、sha256 校驗、getfilelink + HTTP Range、影片縮圖、
renamefile 搬移（確認不需重傳）、diff、建立上傳連結。每步印 PASS/FAIL。

完成後清除測試資料：

```powershell
pnpm p0:pcloud clean
```

## 5. 注意

- access token 沒有過期時間，但可在 pCloud 帳號設定中撤銷；外洩請立即撤銷。
- 之後 API server 只在後端使用 token，永遠不下發給瀏覽器。
