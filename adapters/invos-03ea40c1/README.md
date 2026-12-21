# 發票存摺適配器（invos-03ea40c1）

## 上游與位址

- 上游：發票存摺 MCP（invos MCP），`tw.com.invos/invoice-mcp`，倉庫 `mdata-group/invoice-mcp`。
- 遠端端點：`https://mdata-mcp.invos.com.tw/invoice/mcp`，使用 Streamable HTTP。
- 本適配器 ID：`invos-03ea40c1`。
- 可定址物件：`invos-03ea40c1@period=<current|民國年期別>`。
  - `invos-03ea40c1@period=current`：先呼叫 `get_current_invoice_period` 取得目前期別，再呼叫 `list_invoices` 讀取該期發票。
  - `invos-03ea40c1@period=11506`：直接呼叫 `list_invoices` 讀取指定期別；期別由民國年加偶數月份組成，例如 `11506` 代表民國 115 年 5–6 月。

## 部署

1. 將 `asg-extension.json`、`index.mjs` 放入適配器目錄，並把 `gateway.yaml` 片段合併到閘道設定。
2. 兩個原生工具各自綁定一個遠端 MCP 來源，皆為唯讀：`get_current_invoice_period`、`list_invoices`。
3. 設定環境變數 `INVOS_MCP_AUTH`，值為完整標頭內容：`Bearer <你在發票存摺 App 內產生的金鑰>`。金鑰本身以 `Bearer` 加一個半形空格開頭，請整串放入環境變數，不要寫入設定檔或提交到版本庫。
4. 重新載入閘道後，以 `invos-03ea40c1@period=current` 驗證。

## 憑據要求

- 必須有台灣「發票存摺」App 帳號，且電子發票載具已完成歸戶。
- 必須在 App 的「個人設定 › 隱私與通知 › 我的金鑰」建立唯讀金鑰；金鑰只顯示一次，有效期限最長 180 天。
- 上游整個服務都需要有效的 `Authorization: Bearer ...`；沒有金鑰時連工具清單都無法列出，因此沒有無需憑據的公開範例。金鑰只對應單一帳號，只能讀取自己的發票。
- 401 或授權相關錯誤會回報為 `OBJECT_AUTH_REQUIRED`；其他上游失敗回報為 `OBJECT_READ_FAILED`；位址格式錯誤回報為 `OBJECT_INVALID_REF`。

## 實作行為

- 僅透過 `ctx.mcp.call` 呼叫 `get_current_invoice_period` 與 `list_invoices`，不呼叫任何寫入操作。
- `period=current` 的 `data.current_period` 保留目前期別工具的原始回應；`data.period` 為實際查詢期別。
- `list_invoices` 回應若為陣列，或含 `invoices`、`items`、`records`、`list`、`data` 陣列欄位，會放入 `data.invoices`，其餘中繼資料放入 `data.list_meta`；無法辨識時保留於 `data.invoice_result`。發票列沒有另設獨立位址，依契約內嵌於期別物件。
- 未提供搜尋引擎：已知上游只有兩個唯讀工具，沒有可查證的搜尋工具或公開 URL 搜尋能力。

## 未實測與限制

- 作者環境沒有可用的發票存摺金鑰，因此未對遠端端點進行實際連線或端到端驗證；以上行為依公開文件與工具名稱實作。
- 節選材料未提供兩個工具的完整輸入／輸出 Schema。`list_invoices` 以 `{ period }` 作為參數是依文件中期別查詢與期別格式描述實作，未經實際呼叫確認；若上游 `docs/tools.md` 的實際欄位不同，需調整呼叫參數與回應解析。
- 文件提到上游 Skill 會處理分頁與日期篩選，但節選未提供分頁游標、頁碼或日期篩選的欄位名稱與語意，因此本適配器只執行一次 `list_invoices` 呼叫，不自行猜測或補充分頁、日期參數；若上游預設只回傳部分清單，目前不會自動翻頁。
- 詳細設定仍以上游官方倉庫與 `docs/tools.md` 為準；回報問題時切勿附上金鑰。
