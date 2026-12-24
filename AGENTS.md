本專案使用 Vinext 的 Next.js 相容 API，未安裝 `next`。修改框架相關程式前，查閱 `node_modules/vinext/README.md`、已安裝的 shims／types 與官方文件。

## 開發

- 管理 API 必須由 `lib/ensure-admin.ts` 的 `requireAdmin` 驗證 `x-admin-token`。唯一例外是垃圾桶媒體預覽（GET `/api/trash?file=`），可以只用同來源的登入 Cookie。
- 程式在 Workers runtime 執行，不要加入 `next`。Next 相容型別由 `vinext typegen` 與 `vinext/types` 提供，binding 型別由 `wrangler types` 產生，兩者都包含在 `npm run typecheck`。
- Node 版本依 `.nvmrc`，指令依 `package.json`，環境設定依 `.dev.vars.example`。
- 沿用 `app/api/`、`lib/r2/`、`lib/upload/`、`components/media/` 的共用流程；限制的數字以程式為準：資料夾與批次在 `lib/constants.ts`，上傳在 `lib/upload/constants.ts`，其餘在各自的模組。
- 介面維持深色、思源黑體（Noto Sans TC）與以照片為主的攝影集版面，工具列保持精簡，管理動作集中在底部的管理列。共用樣式與動畫在 `app/globals.css`；新動畫要能在 `prefers-reduced-motion` 時停用，並支援鍵盤操作。

## R2

- 未經明確授權，不得新增、移動、覆寫或刪除正式 R2 物件。本機開發與測試只用模擬 bucket，不得為 `ALBUM_BUCKET` 加上 `remote: true`。
- R2 透過 `ALBUM_BUCKET` binding 存取（`lib/r2/core.ts`）。複製是 `get` 後以 `onlyIf: If-None-Match: *` 的 `put` 寫入；保留大小驗證、衝突處理與 `customMetadata`（縮圖靠它對應原檔），確認複製後才刪除來源。
- 寫入一律用 `core.ts` 的 `putObject`、`deleteObjects`、`copyObjectWithinBucket`。會改變總容量的操作要呼叫 `recordBytes`，結果不確定時不帶參數呼叫，否則容量統計會失準。
- 寫入與需要驗證的請求都經 Durable Object `ALBUM_MUTATIONS`（`lib/album-mutations.ts`），寫入、容量查詢與排程清理依序執行，管理密碼驗證不排隊。是否為寫入依 HTTP 方法判斷，不要在 GET 路由寫入 R2。`/api/` 底下的 GET 除了公開的 `/api/media` 都會經過它；新增公開的 GET 路由要在 `needsMutationCoordinator` 放行。
- `.family-album-trash/` 與 `.family-album-thumbs/` 是保留路徑，一般 API 不得操作。到期時間在移入時決定，改保留天數不追溯；`worker.ts` 每小時只清理有效且到期的項目。
- 不得提交管理密碼、`.env.local` 或 `.dev.vars`。

## 驗證

- 功能或依賴異動跑 `npm run verify`；框架或互動異動另跑 `npm run test:e2e` 與 `npm run test:e2e:worker`。
- 文件要核對指令、路徑、連結與實作。
- 升級依賴前先看 README 的「依賴維護」，覆寫、版本限制與 `allowScripts` 都在那裡。

## Cloudflare 與文件

- 資源管理優先用 `cf`（Windows 用 `cf.cmd`）：先 `cf cli search`，再以 `cf schema` 或 `--help` 確認參數。
- 開發、建置與部署維持 `wrangler.jsonc` 與 Vinext／Wrangler。遷移到 `cf` 要先跑 `cf migrate --dry-run` 並取得授權，再更新配置、依賴、scripts 與 CI，並驗證 bindings、資源 ID、routes、triggers 與部署。
- 推送 `main` 會觸發 Workers Builds 部署正式站，推送前先取得同意。GitHub Verify 只驗證，不會擋下部署。本機測試或 dry-run 不算正式環境驗證。
- README、文件與提交訊息使用 `humanizer`（使用前確認版本與上游更新），保留事實與限制；提交訊息用中文。10 GB 容量條不能宣稱為伺服器配額或零費用保證。
- `CLAUDE.md` 只引用本檔。
