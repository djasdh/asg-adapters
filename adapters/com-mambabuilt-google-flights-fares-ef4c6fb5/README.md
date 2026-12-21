# Google Flights 票价适配器

适配器 ID：`com-mambabuilt-google-flights-fares-ef4c6fb5`

## 上游

- 注册表名称：`com.mambabuilt/mcp-google-flights-fares`（npm 包 `@mambalabsdev/mcp-google-flights-fares@1.0.6`，stdio）。
- 远端地址：`https://mcp.mambabuilt.com/google-flights-fares/mcp`（streamable-http）。
- 唯一原生工具：`get_google_flights_fares`。按一组航线与出发日期启动 Apify actor，返回每个航班选项一行，含价格、航空公司、航班号、起降时间、时长、经停、中转、排放等；另有每次搜索的汇总行。本适配器只读调用该工具，不做任何写操作。
- 证据来源：仓库 README、`package.json`、MCP 注册表清单及 `src/index.ts` 节选。

## 凭据要求

- 上游调用需要 Apify API token（`APIFY_TOKEN`，来自 https://console.apify.com/account/integrations）。网关以 `env:APIFY_TOKEN` 注入，不在仓库中保存任何实际凭据。
- 未设置或无效的 token 时，上游返回带 `APIFY_TOKEN`/`Invalid Apify token` 的错误，适配器会映射为 `OBJECT_AUTH_REQUIRED`；账户余额不足等其它失败映射为 `OBJECT_UPSTREAM_ERROR`。
- 工具列表本身无需 token 即可列出，但任何实际查询都需要 token，因此没有无凭据可成功读取的公开示例。
- 远端 streamable-http 入口的鉴权头在材料中未说明，故网关默认使用 stdio（npx）部署；若改用远端，需要自行确认其鉴权方式。

## 部署

按 `gateway.yaml` 启动：`npx -y @mambalabsdev/mcp-google-flights-fares@1.0.6`，环境变量 `APIFY_TOKEN`。需要 Node.js 18 及以上。若上游查询较长，单次调用可能超过网关 `timeout_ms`（当前 600000 毫秒），可按需调大。

## 地址与对象

仅声明上游能独立定位的两个对象，价格与排放是 `flight` 行数据的内嵌字段，不另建对象：

- `com-mambabuilt-google-flights-fares-ef4c6fb5@route=BOS-LIS:2027-03-03`：集合对象，某航线某出发日期的全部航班选项；`items` 为指向 `flight` 的引用。示例日期可用，但须在出发日 330 天以内。
- `com-mambabuilt-google-flights-fares-ef4c6fb5@flight=BOS-LIS:2027-03-03:0`：单条航班选项原始行数据；序号为过滤掉汇总行后的 0 基位置。`links.route` 指向同日该航线的集合对象。

固定查询口径：单程（`trip_type: "one_way"`）、经济舱、1 名成人、USD，其余参数取上游默认值。地址中机场用三字大写代码，由适配器拼成上游要求的 `XXX to YYY` 形式，日期按 `YYYY-MM-DD` 校验。

所有已知 ref 均可在冷启动时直接 `fetch`：适配器内部会为对应航线和日期重新调用上游工具，不依赖之前的搜索结果、工具列表或会话。

## 未实测与已知限制

- 未实际用凭据联网验证上游响应。节选中 `src/index.ts` 被截断，未看到结果返回结构；适配器优先读取 `structuredContent`，再解析 `content` 文本 JSON，并兼容顶层数组或 `rows`/`items`/`results`/`data` 包裹键。若上游实际结构不同，会抛出 `OBJECT_UPSTREAM_ERROR` 而非返回空壳。
- 汇总行识别依据 `type`/`row_type`/`kind` 含 `summary` 或布尔标记，为防御性推断；`flight` 的 `data` 保留原始行字段，未重命名字段。
- `flight` 引用依赖结果顺序，而 Google Flights 的排序会随时间和抓取变化，同一序号在不同时刻可能指向不同航班；需要长期稳定标识时应按查询重新获取集合再取用。
- 每次解析都会触发一次 Apify actor 运行，上游按运行启动和返回的航班行计费；集合与单条引用各调用一次，未做缓存。
- 仅支持三点大写机场代码，不支持材料中提到的城市名或别名写法；不支持往返、多日期、多币种、多乘客参数。
- 未提供搜索能力（`provides` 为空），因为只有按航线与日期的精确查询，不做自由文本解析。
