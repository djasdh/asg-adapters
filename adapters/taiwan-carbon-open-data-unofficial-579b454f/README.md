# 台灣碳排係數與碳排計算（非官方）ASG 單源適配器

- adapterId：`taiwan-carbon-open-data-unofficial-579b454f`
- 上游：`taux-io/carbon-mcp`（Taiwan Carbon Open Data (Unofficial)），GitHub 專案 `https://github.com/taux-io/carbon-mcp`
- 上游 MCP 端點：`https://carbon.taux.io/mcp`（遠端 Streamable HTTP）
- 部署方式：上游已部署在 `https://carbon.taux.io`，本適配器不需在本機啟動程序，`gateway.yaml` 以 `type: http` 直接連線。
- 憑據要求：基本唯讀查詢不需要註冊或 API Key。上游同步環境部產品碳足跡 `CFP_P_02` 時需要伺服器端 API 金鑰，但這是上游維運設定，不屬於本適配器；本適配器不設定任何憑據。

## 物件

- `carbon`：單一排放係數，以係數 ID 定址。例如 `taiwan-carbon-open-data-unofficial-579b454f@carbon=tw-electricity-2025-industry-inventory`。解析時呼叫上游 `get_emission_factor`。
- `emission`：排放量計算結果。地址帶 `factor_id`（或 `refrigerant_blend` JSON）、`quantity`、`quantity_unit`，可選 `year`、`factor_version`、`optional_context` JSON。解析時呼叫上游 `calculate_emissions`。
- `inventory`：盤查清冊結果。地址帶 `inventory_year` 與 URL 編碼的 `items` JSON 陣列，解析時呼叫上游 `build_inventory`。

## 搜尋

提供 `gateway.search:taiwan-carbon-open-data-unofficial-579b454f`，呼叫上游 `search_emission_factors`，將回傳的係數資料轉為可定址的 `carbon` 引用與單行文字。

## 限制與未實測

- 僅唯讀查詢與計算，不呼叫任何寫入操作；碳費試算、比較、方法論與版本查詢等未在此適配器暴露。
- 上游要求燃料燃燒提供低位熱值、冷媒提供計算依據；缺失時由上游回報錯誤，適配器原樣傳遞訊息。
- 本適配器依公開 README 與工具 Schema 實作，未在實際 gateway 執行環境對正式端點逐項實測；上游若變更工具回應形狀，解析可能受影響。
