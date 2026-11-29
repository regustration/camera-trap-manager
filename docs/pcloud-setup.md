# pCloud 開發者 App 申請與 P0 驗證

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

## 2b. 備案：帳號密碼登入（**目前對有兩步驟驗證的帳號行不通**）

不建立 App，直接用帳號密碼換取 token：

```powershell
pnpm p0:pcloud auth-password
```

- 在終端機輸入 email 與密碼（密碼不會顯示、不會寫入檔案或紀錄），只儲存取得的 `auth` token。
- 官方文件有這個方法：`userinfo` 加 `getauth=1`、`username`、`password`，回應會帶 `auth` token（<https://docs.pcloud.com/methods/intro/authentication.html>）。
- 正式部署仍建議改用 OAuth App（可個別撤銷、不綁個人密碼）。
- 成功時直接跳到第 4 節。

### 2026-11-29 實測結果：帳號有兩步驟驗證時失敗

- 第一次呼叫回 `1022 Please provide 'code'`，腳本照設計詢問驗證碼。
- **pCloud 沒有寄出簡訊，已登入的裝置也沒有收到驗證碼通知。** 帳號的兩步驟驗證除了簡訊，也會把驗證碼推到已登入裝置的通知裡；這兩條管道都沒動作，所以用 `userinfo` 登入似乎根本不會觸發寄碼（網頁登入應該有另一個步驟負責，文件沒寫）。
- 以 `code` 參數帶入**復原碼**（8 個字元）重送，**仍回同一個 `1022`**。
- 復原碼每組只能用一次；這次失敗是否耗掉一組，不確定（可到 pCloud 帳號安全設定查看剩餘組數）。

### 第二輪：第一次呼叫改打 `/login`（2026-11-29）

依第三方開源專案（techdiscoveryapps/pcloud-ugreen-nas）的做法，第一次呼叫改打 `/login`，帶驗證碼時才改打 `/userinfo`：

- `/login` **實際存在**（官方文件說「沒有叫 login 的方法」），但要求文件沒寫的參數：`deviceid`（缺少時回 `1141`）與 `os`（缺少時回 `1149`；目前送 `4`，是該專案用的值，意義不明，可用環境變數 `PCLOUD_OS` 覆寫）。`deviceid` 是第一次執行時產生的隨機 UUID，存在 `packages/pcloud/.pcloud-device.json`（已 gitignore）。
- 補齊後回 **`2297 Two factor authentication required.`**，回應的欄位名稱是 `result, userid, tfatype, token, hasdevices, error`（只記名稱，不記內容）。`tfatype` 是 `1`（該專案標為簡訊，非官方說法）。
- **簡訊與已登入裝置的通知仍然都沒有出現**；沒收到驗證碼，所以中止，沒有輸入任何碼，也沒有動用復原碼。
- 官方方法清單、錯誤頁、官方 PHP/JS/Java SDK 讀到的部分，**都沒有**兩步驟驗證的方法或參數，也沒有 `2297`、`hasdevices` 與登入回應裡 `token` 的說明。
  推測是要用這個 `token` 再呼叫另一個方法才會寄碼，但**沒有任何依據**；不要憑空猜方法名稱去打真實帳號。
- 用 `PCLOUD_LOGIN_METHOD=userinfo` 可退回只打 `/userinfo` 的舊行為（會得到 `1022`）。

### 文件沒寫、尚未查清的事

官方 API 文件、pCloud 說明中心與 Python SDK 的說明，都**沒有**以下內容：

- API 登入時，兩步驟驗證碼要用哪個參數送（`code` 只是從錯誤訊息推測，實測帶復原碼沒有成功）。
- 是否要先呼叫某個方法，pCloud 才會寄出簡訊或通知。
- API 是否接受復原碼。
- API 是否有「信任裝置」機制（說明中心只說網頁登入可信任裝置 30 天）。

`1022` 在官方文件裡也出現在 `verifyemail`、`resetpassword` 等方法，看起來是通用的「缺少 `code` 參數」，不一定專指兩步驟驗證。
rclone 論壇也有人在 2026 年 4 月遇到同一個錯誤（<https://forum.rclone.org/t/pcloud-cleanup-fails/53644>），貼文沒說明原因。

### 可行的下一步

1. **等 OAuth App 核准**（主要路線）。這條路不需要兩步驟驗證碼。
2. **問 pCloud 支援**：App 為什麼一直 pending；以及「API 帳號密碼登入有開兩步驟驗證的帳號，驗證碼用哪個參數、要先呼叫哪個方法讓系統寄碼」。
3. **先確認 pCloud 現在到底寄不寄碼**：用無痕視窗到 my.pcloud.com 登入，看簡訊或已登入裝置的通知有沒有出現。
   有收到 → 寄碼是網頁登入的另一個步驟，API 要找到那個請求；沒收到 → pCloud 端目前有問題（11 月底有一則未證實的報導提到 pCloud Pass 遭攻擊、簡訊延遲，兩個服務共用驗證系統），與我們的程式無關。
4. **看網頁登入實際送了什麼**：在 my.pcloud.com 登入時，用瀏覽器開發者工具的 Network 分頁看請求的**參數名稱**（只記名稱；密碼、驗證碼、token 不要貼到任何地方）。
5. 不要為了測試關掉兩步驟驗證，也不要再用復原碼隨意試參數。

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
