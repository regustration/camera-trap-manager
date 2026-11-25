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

## 2b. 備案：docs.pcloud.com 的 My Apps 壞掉時（2026-11 實測：已登入或無痕皆空白/打不開登入）

不建立 App，直接用帳號密碼換取 token，足夠跑 P0 驗證：

```powershell
pnpm p0:pcloud auth-password
```

- 在終端機輸入 email 與密碼（密碼不會顯示、不會寫入檔案或紀錄），只儲存取得的 `auth` token。
- 若帳號啟用兩步驟驗證，這條路可能被拒絕，屆時需等 My Apps 修復或聯絡 pCloud 支援。
- 正式部署仍建議改用 OAuth App（可個別撤銷、不綁個人密碼）。
- 之後直接跳到第 4 節。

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
