# Family Album

家庭相簿：資料夾、媒體預覽、上傳、重新命名、移動與垃圾桶。瀏覽公開，管理需要密碼。

使用 React、Vinext、Vite、Cloudflare Workers、R2 與 Durable Objects。

## 開發

使用 `.nvmrc` 的 Node 24.21.0：

```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run dev
```

網址為 `http://localhost:3000`。本機使用模擬 bucket，不會讀寫正式相簿。`npm run dev` 的資料在 `.wrangler/state`，`npm run start` 另存於 `dist/server/.wrangler/state`，重新建置會清掉。

## 設定

`wrangler.jsonc` 綁定 R2 bucket `family-album`（`ALBUM_BUCKET`）與 Durable Object `ALBUM_MUTATIONS`。其餘設定本機放 `.dev.vars`，正式環境放 Workers Dashboard 的 Variables and Secrets，`ADMIN_ACCESS_TOKEN` 設為 Secret。

| 變數                            | 用途／預設值                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_ACCESS_TOKEN`            | 必填，管理密碼，只能用半形字元（不能含中文）                                                                                                                                          |
| `ADMIN_RATE_LIMIT_MAX_FAILURES` | 單一來源在 5 分鐘內的密碼錯誤上限，預設 5 次。IPv4 以位址計，IPv6 以 /64 網段計。已登入的裝置不受影響                                                                                 |
| `MAX_IMAGE_SIZE_MB`             | 圖片單檔上限，預設 10、最高 32                                                                                                                                                        |
| `MAX_VIDEO_SIZE_MB`             | 影片單檔上限，預設與最高皆為 32                                                                                                                                                       |
| `TRASH_RETENTION_DAYS`          | 垃圾桶保留天數，預設 15，可設 1–365，只套用到之後移入的媒體。設定無效時，媒體無法刪除，垃圾桶也打不開，每小時的到期清理不受影響                                                       |
| `MAX_FOLDER_OPERATION_OBJECTS`  | 單一請求可改名、移動或刪除的資料夾物件數上限，多個資料夾合併計算，含子資料夾的檔案與資料夾標記。預設 450，依 Workers Free 每次請求 1,000 次 R2 呼叫估算。設定無效時，資料夾操作會失敗 |

## 指令

| 指令                      | 用途                                           |
| ------------------------- | ---------------------------------------------- |
| `npm run dev`             | 開發服務                                       |
| `npm run build`           | 建置 Worker                                    |
| `npm run start`           | 讀取 `.dev.vars`，本機預覽已建置 Worker        |
| `npm run typecheck`       | Worker 型別、Vinext 路由型別與 TypeScript 檢查 |
| `npm run verify`          | 相容性、型別、單元測試、建置與 Worker 整合測試 |
| `npm run test:e2e`        | 開發模式桌面／手機 E2E                         |
| `npm run test:e2e:worker` | 已建置 Worker 的桌面／手機 E2E                 |
| `npm run deploy:dry-run`  | 建置並檢查部署配置，不發佈                     |
| `npm run deploy`          | 建置並發佈 Worker                              |

## 驗證與部署

```powershell
npx playwright install chromium --only-shell
npm audit
npm run verify
npm run test:e2e
npm run test:e2e:worker
```

測試只用模擬 R2 與假密碼。E2E 結果在 `.cache/playwright-results/`，CI 失敗時上傳為 `playwright-traces-*` artifact，保留 5 天。

推送 `main` 後由 Cloudflare Workers Builds 部署，不會等 GitHub Verify 的結果，所以先開 PR，檢查通過再合併。Dashboard 設定：

- Production branch：`main`
- Root directory、Build command：留空
- Deploy command：`npm run deploy`
- Node：24.21.0

## 媒體存取與登入

相簿公開瀏覽。瀏覽器透過同一個 Worker 的 `/api/media?file=…` 讀取檔案，影片可分段讀取，回應使用 `private, no-store`。每次讀取都會用到 Worker 請求與 R2 操作，縮圖會先查原檔是否仍存在。

bucket 不要開啟公開的 `r2.dev` 網址或綁定自訂網域，否則知道路徑的人不必登入就能讀取垃圾桶裡的檔案。相簿網域若設了快取規則，要讓 `/api/*` 略過快取。

登入時才傳送管理密碼。瀏覽器以 `HttpOnly`、`Secure`、`SameSite=Strict` Cookie 搭配頁面記憶體中的隨機 `x-admin-token` 操作。管理模式固定 15 分鐘到期，重新整理頁面要再登入。登出會撤銷該次登入。同來源的垃圾桶圖片和影片可用有效 Cookie 預覽。直接呼叫 API 仍支援以 `x-admin-token` 傳管理密碼。

## 垃圾桶

從管理模式畫面下方的管理列開啟，可預覽、還原或永久刪除媒體。原位置已有同名項目，或項目已到期，就無法還原。到期項目由每小時排程刪除。

垃圾桶放在 `.family-album-trash/`，縮圖放在 `.family-album-thumbs/`。這兩個是保留路徑，不能當一般資料夾使用。保留中的媒體和縮圖都計入 R2 用量，永久刪除或到期清理時一併刪除，無法復原。

相簿沒有另存副本，網頁上傳的 JPEG 也不是原檔，原始照片請另外保存。

## 使用限制

- 每批最多 20 個檔案、共 32 MiB（以壓縮後大小計）。支援 JPEG、PNG、WebP、GIF、AVIF、HEIC／HEIF、MP4、WebM、QuickTime。選檔視窗不列 HEIC／HEIF，iPhone 通常會因此改交 JPEG，讓其他裝置的瀏覽器也能顯示；要保留 HEIC 原檔請用拖曳上傳。
- 網頁上傳 JPEG 時將長邊限制在 1920px，重新編碼為 WebP 或 JPEG，不保留原始 EXIF。轉檔失敗就取消這批上傳。其他格式保留原檔，影片、HEIC、HEIF、AVIF 和前 256 KiB 偵測到拍攝資訊標記的檔案會先跳出提醒。提醒無法涵蓋所有定位資料，直接呼叫 API 或已上傳的檔案也不會自動移除定位。
- 新上傳的圖片達 32 KiB 時，瀏覽器會嘗試產生長邊最大 480px、最多 40 KiB 的縮圖。既有照片、無法產生縮圖或縮圖載入失敗時，清單使用原圖。訪客瀏覽時，照片牆放大的那一格一律用原圖。
- Durable Object 保存容量統計。第一次查詢、上次核對超過 24 小時後再查詢、寫入結果不確定或手動指定 `/api/media/usage?force=true` 時會重新掃描。平時依新增及永久刪除的位元組數增減，從其他工具修改 R2 後可能暫時看不到變動。
- 開啟資料夾時會載完整份清單（每頁最多 200 項）才排序，縮圖捲到附近才下載。日期取自檔名裡的上傳時間，移動、改名與還原後不變；沒有上傳識別碼的檔案顯示 R2 的寫入時間。
- 相簿封面用資料夾清單前 12 項裡的第一張圖片，沒有圖片時改看第一個子資料夾。卡片捲到附近才讀取，每個資料夾會多用一到兩次清單請求和一張縮圖，頁面開著時只讀一次。
- 資料夾名稱以日期開頭（例如 `2025-03-06京都旅行`）時，標題和日期分開顯示，並依日期排序、依年份分組；其他資料夾依名稱排在後面。
- 資料夾最多兩層，名稱最多 30 字。一次最多移動或刪除 200 項，每 10 項一個請求。
- 資料夾操作超過 `MAX_FOLDER_OPERATION_OBJECTS` 時，超出的資料夾會被擋下，排在前面的可能已經完成。要先分批搬走內容。
- 刪除資料夾會把內容上移一層，資料夾本身無法還原。
- 10 GB 容量條只是前端提醒，不是伺服器配額或零費用保證。批次操作不是交易，失敗時可能已完成一部分；批次移動的錯誤回應會以 `completedKeys` 列出已移走的項目。
- 寫入依序執行。有人上傳時，其他上傳、整理與容量查詢會等它傳完，瀏覽和登入不受影響。
- 密碼限速的計數存在 Durable Object 記憶體，閒置、重新啟動或部署後歸零。
- Workers Free 每日 10 萬次請求，用完後整站要到台灣時間 08:00 才恢復。

## 依賴維護

- `overrides`：`satori` 的 `fflate` 固定 0.7.5（0.8 不相容）。移除前確認上游已修補，並通過 `npm audit` 與完整驗證。
- `overrides` 的 `ws` 固定 8.23.4。`miniflare` 與 `@cloudflare/vite-plugin` 目前指定 8.23.1，`npm audit` 會回報 4 個高風險公告，只影響開發工具。兩者都改用 8.23.4 以上的版本後才能移除，移除後再跑一次 `npm audit`。
- `@cloudflare/vite-plugin` 留在 1.x。2.x 只讀 `cloudflare.config.ts`，升級前要先把 `wrangler.jsonc` 遷移過去。
- `allowScripts` 只核准 `esbuild` 與 `workerd`，版本要與 lockfile 一致。被阻擋時用 `npm install-scripts ls` 檢查。
- npm 12 預設 `allow-remote=none`，`npm update` 會在 `@tailwindcss/oxide-wasm32-wasi` 失敗；改用 `npm install <套件>@<版本>`。
