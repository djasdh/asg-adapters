# kildeverk-aad5b632

Kildeverk 单源适配器。适配器身份为 `kildeverk-aad5b632`，上游平台/服务身份为 `io.github.Solvelangseth/kildeverk`、MCP 端点 `https://kildeverk.fly.dev/mcp`，版本依据注册信息为 `0.2.1`。适配器只通过 `ctx.mcp.call` 只读访问上游，不直接发起 HTTP 请求。

## 对外能力

### 搜索

- 引擎身份：`engine.group = "gateway.search"`，`engine.name = "kildeverk"`，`engine.id = "gateway.search:kildeverk"`，与 manifest 的 `search_engines[0].id` 一致。
- 业务输入：`query` 字符串（必填），`options.recallLimit` 为期望候选数量上限（适配器将其限制在 1 到 25，默认 10）。
- 业务输出：`{ ok, latencyMs, results }`；每条结果为 `{ ref, text }`，`text` 为单行文本。失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 上游工具：`law_search` 与 `transit_search` 并行调用，调用参数先尝试 `{ query }`，失败后尝试 `{ q }`。上游返回包装在 `results`、`items`、`hits`、`laws`、`stops`、`departures`、`data` 等字段中的数组时，适配器会提取该数组；如果这些字段都不存在，也会尝试从 `data.results`、`data.items`、`data.hits` 中提取。
- 中间转换：法律条目从 `id`、`slug`、`lovdataId`、`identifier`、`key` 中取标识，标题从 `title`、`name`、`heading`、`summary` 中取；站点条目从 `stop_id`、`stopId`、`stopPlaceId`、`stop_place_id`、`id`、`code` 中取标识，名称从 `name`、`label`、`title`、`summary` 中取。适配器把标识编码为 `kildeverk-aad5b632@law=<id>` 或 `kildeverk-aad5b632@transit=<id>`，并把多行文本合并为单行。
- 天气对象按经纬度定位，不参与文本搜索。
- 如果两个上游搜索都成功但都没有结果，适配器返回空数组；如果至少一个失败且没有任何结果，则返回 `ok: false`。只要已有来源返回结果，就不因另一来源失败而丢弃这些结果，以单车次或单车次的局部故障也不阻断已验证的部分。

### 对象 `law`

- 业务输入：`kildeverk-aad5b632@law=<lovdata-id>`，例如 `kildeverk-aad5b632@law=LOV-2005-05-20-28`。
- 中间转换与上游工具：解析并 URL 解码 id，然后调用 `law_get`；参数先尝试 `{ id }`，失败后尝试 `{ slug: id }`。
- 业务输出：`{ type: "law", data }`，其中 `data` 是上游返回的非空对象，并保留原始字段、来源、许可和引用信息。
- 失败语义：地址非法抛出 `OBJECT_INVALID_REF`；上游未找到抛出 `OBJECT_NOT_FOUND`；限流抛出 `OBJECT_RATE_LIMITED`；其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`。空对象也按 `OBJECT_NOT_FOUND` 处理。

### 对象 `weather`

- 业务输入：`kildeverk-aad5b632@weather=<lat>,<lon>`，其中纬度为 `[-90, 90]`、经度为 `[-180, 180]`。示例 `kildeverk-aad5b632@weather=59.91,10.75` 直接来自上游 README 的公开的 curl 查询示例。
- 中间转换与上游工具：解析经纬度为数字并校验范围，然后调用 `weather_forecast`，参数为 `{ lat, lon }`。
- 业务输出：`{ type: "weather", data }`，保留上游预报对象、来源、许可和引用信息。
- 不预取其他对象，也不依赖之前的搜索或工具列表。

### 对象 `transit`

- 业务输入：`kildeverk-aad5b632@transit=<stop-place-id>`，例如 `kildeverk-aad5b632@transit=NSR:StopPlace:59872`。
- 中间转换与上游工具：解析并 URL 解码站点标识，然后调用 `transit_departures`；参数依次尝试 `{ stop_id }`、`{ stopPlaceId }`、`{ id }`。
- 业务输出：`{ type: "transit", data }`，返回指定站点的班次看板对象；各条班次作为行内记录保存在 `data` 中，不单独生成不可解析的引用。班次翻页或过滤留给 Agent 在 Python 中处理。
- 该对象未使用 `links`，因为现有上游证据没有给出可验证的关联对象地址或分页链接格式。

## 上游工具与 gateway.yaml

`gateway.yaml` 绑定五个私有原生工具，全部位于 `search.sources`，并全部列在 `extensions.kildeverk-aad5b632.mcp_sources` 中：

| 网关绑定键 | 上游工具 | 端点工具集过滤 | 用途 |
| --- | --- | --- | --- |
| `kildeverk_weather_forecast` | `weather_forecast` | `?tools=weather` | 读取天气对象 |
| `kildeverk_law_search` | `law_search` | `?tools=law` | 搜索法律候选 |
| `kildeverk_law_get` | `law_get` | `?tools=law` | 按标识读取法律 |
| `kildeverk_transit_search` | `transit_search` | `?tools=transport` | 搜索交通站点候选 |
| `kildeverk_transit_departures` | `transit_departures` | `?tools=transport` | 读取站点班次 |

传输方式为远端 Streamable HTTP，`type: http`，没有认证头，也没有 YAML 锚点或密钥占位。端点支持 `?tools=...` 过滤工具集；README 说明被过滤掉的工具按名称调用时仍可运行，但这里尽量只按所需工具集绑定。超时时间为 30000 毫秒。

部署时将四个文件放入同一扩展包目录，manifest 的 `entry` 为 `index.mjs`；网关加载 `gateway.yaml` 片段并注册 `extensions.kildeverk-aad5b632`。如平台使用独立的环境变量配置文件，本适配器不需要配置任何变量。

## 凭据要求与上游限制

- 上游 README 明确说明：无需注册、无需 API key、无认证。因此没有凭据占位，也不需要登录态。若未来端点变更要求认证，当前绑定会失败，需要增加仅以 `env:NAME` 占位的认证头。
- 上游限制：每个客户端地址每分钟 60 次调用，允许 20 次突发；超限返回 HTTP 429 与 `RATE_LIMITED`。适配器将其映射为 `OBJECT_RATE_LIMITED`，搜索返回 `kind: "api"` 的错误消息。
- 参数探针（先 `{ query }` 再 `{ q }`、先 `{ id }` 再 `{ slug }`、先 `{ stop_id }` 再 `{ stopPlaceId }` 再 `{ id }`）在首次失败时会额外消耗一次调用；确认上游真实参数后应删去多余分支以降低限流风险。

## 未实测与证据限制

- 仓库节选只有 README、插件/注册元数据和许可证，没有 MCP 工具清单或工具 Schema。上述工具名依据 README 的工具集表（`law`、`weather`、`transport`）和公开 JSON API 路径 `/v1/weather/forecast` 推断；参数名与返回字段包装方式同样属于推断。上线前必须用上游 `tools/list` 或实际调用核对，若工具名不同，只改 `gateway.yaml` 的 `tool` 以及 `index.mjs` 中对应的来源键即可。
- 未进行真实联网调用：天气示例坐标来自文档，但返回结构未验证；法律示例 `LOV-2005-05-20-28` 采用 Lovdata 官方法律编号格式，交通示例 `NSR:StopPlace:59872` 采用 Entur 国家站点注册格式，这两个示例均未在本次环境中实际读取成功过。若上游使用 slug 或不同编号体系，应从搜索结果中获取真实标识，或先在 `law_get` / `transit_departures` 的实测后更新示例。
- 上游实际返回可能把结果放在其他字段、使用数字 ID、返回数组或其他包装形式；当前提取逻辑只覆盖公开文档可合理推断的常见包装，遇到未覆盖结构时会报 `OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`，而不会构造假数据。
- 没有实现跨对象组合、筛选、分析或导出；没有预取关联对象；没有实现分页，因为证据中没有可验证的分页契约。
