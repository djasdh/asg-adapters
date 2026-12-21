# Google Flights 实时票价适配器

## 上游

- 上游服务：`com.flightpowers/google-flights`，仓库 `mtnrabi/google-flights-mcp`，版本 `1.2.0`。
- 远端地址：`https://flights.flightpowers.com/mcp`，传输方式为 MCP Streamable HTTP。
- 能力来源：Google Flights 实时票价与价格判断。该服务只查询和报价，不执行下单或预订。
- 上游文档说明结果会很快过期；每次需要当前价格时应重新读取，并使用返回中的 `fetched_at` 说明获取时间。

## 适配器身份与对象

适配器 ID 为 `google-flights-search-real-time-fare-75e27b43`，平台与适配器身份分开，所有地址由该适配器命名空间下的 `flight` 与 `price` 对象组成。

- `flight`：一次搜索结果中的单个航班行程。地址格式：

  ```text
  google-flights-search-real-time-fare-75e27b43@flight?origin=TLV&dest=LCA&depart=2026-10-01&index=0
  ```

  往返行程用 `nights=5..7` 或 `nights=5` 指定晚数或晚数范围，`dest` 可用逗号传入多个机场，`depart` 可用 `起..止` 表示日期范围，`adults` 可选。`index` 是该次搜索返回列表中的结果序号，从 0 开始。

- `price`：同一航班结果中的票价与价格判断视图，只保留价格相关字段及购买链接，地址参数与 `flight` 相同。它本质上是 `flight` 的内嵌票价信息，适配器提供独立地址方便直接寻址，两个对象通过 `links` 相互关联。

`ref` 是完整的可冷启动地址，不依赖先前的搜索或会话；适配器会按地址中的参数重新调用上游搜索，再取指定 `index` 的结果。结果序号超出范围或没有结果时返回 `OBJECT_NOT_FOUND`。

## 搜索入口

适配器提供搜索引擎 `gateway.search:google-flights-search-real-time-fare-75e27b43`，查询语法为：

```text
TLV to LCA 2026-10-01
TLV to FCO 2026-05-01..2026-05-31 nights 5..7
```

`to` 也可写成 `->` 或 `-`；目的地可写逗号分隔的多个三字机场码；带 `nights` 表示往返行程。搜索返回 `flight` 引用，正文为上游结果中的关键字段，便于定位后继续通过 `resolve` 读取完整行程或票价。

## 凭据要求

- 网关通过 HTTP 头 `x-rapidapi-key` 传递 RapidAPI 密钥，配置中只使用环境变量占位 `env:FLIGHT_LIVE_RAPIDAPI_KEY`，仓库中不包含任何实际凭据。
- 需要先在 RapidAPI 订阅 Google Flights Live API 并设置环境变量 `FLIGHT_LIVE_RAPIDAPI_KEY`。没有携带任何凭据的请求上游会返回 `401`，本适配器无法凭无凭据方式成功读取数据。
- 上游 README 另提供“使用 Google 登录后每天 10 次免费搜索”的试用方式，但该方式依赖客户端完成 OAuth 登录流程，无法用固定的 `x-rapidapi-key` 头替代；本网关配置走的是 API Key 方式。
- 上游响应可能包含 `search_status: "trial_exhausted"`、配额不足或价格数据过期等情况；适配器会将它们映射为带明确 code 的错误，不会把上游错误或空结果当作业务对象返回。

## 部署

1. 在网关所在环境设置 `FLIGHT_LIVE_RAPIDAPI_KEY`。
2. 将本目录的 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段加载到 ASG 0.6.2 网关。网关使用两个独立 MCP 源分别绑定上游的单程搜索和往返搜索工具，并将二者都加入本扩展的 `mcp_sources`。
3. 通过 `engine` 或 `resolve` 调用；适配器只调用只读搜索工具，不调用任何写操作。

## 未实测情况与核对项

- 本次交付未联网实测上游，因为环境未提供可用的 RapidAPI 凭据，也不应假设存在可用凭据。
- 上游仓库节选未给出工具声明的完整参数 Schema 与响应字段清单；实现按 README 描述的两个航班工具 `search_one_way_flights`、`search_round_trip_flights` 以及参数 `origin`、`destinations`、`departure_date_from`、`departure_date_to`、`nights_min`、`nights_max`、`adults` 接入，并对响应字段采用兼容解析。部署前应核对实际上游工具名、入参名和结构化结果路径，如有差异只需调整网关 `tool` 字段及适配器内的参数映射。
- 上游价格、结果条目数量、免费额度、配额和错误码表现均可能变化；适配器已按通用价格字段和常见错误文本做容错，但实际返回的字段覆盖范围与 quota 错误文本尚未经过真实调用验证。
