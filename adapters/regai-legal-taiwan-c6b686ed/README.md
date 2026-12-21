# RegAI 台灣法律與機關法規適配器

## 上游與位址

- 適配器 ID：`regai-legal-taiwan-c6b686ed`
- 上游：RegAI Legal MCP (Taiwan)，`tw.regai/legal`，版本 `1.5.0`
- 倉庫：https://github.com/RegAI-tw/regai-legal-mcp
- 遠端 MCP 位址：`https://mcp.regai.tw/mcp`（Streamable HTTP）
- 上游提供唯讀的台灣法律、司法院裁判與憲法解釋，以及 MCP Pro 的機關法規與函釋查詢。

## 對外物件

| 類型 | 地址格式 | 用途 | 憑據 |
|---|---|---|---|
| `law` | `regai-legal-taiwan-c6b686ed@law=<法律名稱>` | 取得全國法規資料庫中的單一法律全文 | 公開，無需憑據 |
| `decision` | `regai-legal-taiwan-c6b686ed@decision=<jid>` | 取得裁判書或憲法解釋全文，例如 `釋字第812號` | 公開，無需憑據 |
| `regulation` | `regai-legal-taiwan-c6b686ed@regulation=<文件id或字號>` | 取得主管機關法規、函釋或公告紀錄 | 需要 MCP Pro |

`regulation` 只依輸入形式選擇上游參數：結尾為「字第…號」時傳 `document_number`，其餘傳 `id`。免費方案或未授權時，上游的升級訊息會轉為 `OBJECT_AUTH_REQUIRED`；查無資料時轉為 `OBJECT_NOT_FOUND`。查詢或工具的其他錯誤直接拋出，不包裝成業務物件。

`agency` 沒有獨立的查詢工具可取得單一機關資料，因此未建立機關物件，避免用靜態清單或空殼充當上游資料。

## 搜尋

```js
// 對外引擎
gateway.search:regai-legal-taiwan-c6b686ed
```

只使用公開的 `search_law_titles`，以繁體中文法律名稱或關鍵字查找官方法律名稱，再將每個名稱轉成可冷啟解析的 `law` 地址。不把裁判、機關函釋或法條片段混入法律名稱結果。若上游只回傳文字，會從文字行中篩選含法律名稱字樣的行；若無法可靠解析，回傳空結果而非猜測地址。

## 部署與憑據

將 `gateway.yaml` 片段併入閘道設定，不需要安裝 npm 套件，也不需要本機命令。

- 公開來源（`search_law_titles`、`get_law_details`、`get_decision_details`）不帶 `Authorization`，可用未登入的 `/mcp` 端點。
- `get_domain_document` 來源使用環境變數 `REGAI_LEGAL_AUTHORIZATION`。需要 Pro 時，在部署環境設定：
  `REGAI_LEGAL_AUTHORIZATION=Bearer <RegAI API Key>`
  不要把實際金鑰寫進設定或版本控制。此處只使用 `env:NAME` 佔位。
- 上游也支援以 OAuth 登入的 MCP 用戶端；本閘道片段是以固定 HTTP 標頭方式接入，OAuth 互動登入不由此適配器處理。

## 未實測與注意事項

- 提供的資料節選沒有包含 `docs/tools.md` 的完整參數 Schema。實作依 README 的工具描述使用 `query`、`law_name`、`jid`、`document_number` 或 `id`；這些欄位名稱及實際呼叫結果尚未在真實帳號下逐項實測。
- 回應同時相容 `structuredContent` 與 MCP `content[].text`。若上游改動欄位或錯誤文案，解析與錯誤映射可能需要調整。
- `regulation` 示例採用金管會字號格式，僅供展示地址形式，未實測該字號目前在 MCP Pro 語料中是否可查到；實際使用時應以真實文件 id 或官方字號為準。
- 法律與裁判資料的公開讀取是預期能力，但實際是否被上游要求登入或授權，仍取決於 RegAI 當下的存取政策。
- 所有工具皆為唯讀；此適配器不呼叫任何寫入或修改操作，也不保存搜尋狀態，任何已知地址都能直接冷啟解析。
