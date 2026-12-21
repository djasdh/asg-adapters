# Ticketmaster 活动与票价适配器

适配器 ID：`com-mambabuilt-ticketmaster-event-pr-182b2725`。Ticketmaster 是上游平台，适配器身份与平台身份分开，不把平台名当作适配器 ID。

## 上游

- MCP 服务：`com.mambabuilt/mcp-ticketmaster-event-prices`，版本 `1.0.5`。
- npm 包：`@mambalabsdev/mcp-ticketmaster-event-prices@1.0.5`。
- 上游仓库：`https://github.com/mambalabsdev/mcp-ticketmaster-event-prices`。
- 官方远端地址：`https://mcp.mambabuilt.com/ticketmaster-event-prices/mcp`。
- 原生工具只有 `get_ticketmaster_event_prices`：按关键词、地区、日期或 Ticketmaster 活动 ID 查询，经 Apify Actor 调用 Ticketmaster Discovery API，返回每个活动一行及票价区间。
- 本适配器仅调用该只读业务工具，不调用其他写操作。

## 对象与地址

只声明 `event`。上游一行代表一场活动，票价区间没有独立 ID，因此内嵌在活动数据中，不另造 `price` 对象；`access-token`、`api` 是配置或凭据概念，也不是用户业务对象。

地址格式：

`com-mambabuilt-ticketmaster-event-pr-182b2725@event=<Ticketmaster 活动 ID>`

示例地址（仅示格式，不代表该活动当前仍存在）：

`com-mambabuilt-ticketmaster-event-pr-182b2725@event=G5diZfkn0B-bh`

已知活动 ID 可直接冷启动解析：适配器内部调用 `get_ticketmaster_event_prices`，传入 `event_ids: [ID]` 和 `api_key`，再从返回行中校验并取出匹配活动。适配器不依赖之前的搜索、会话或工具列表。`links` 不额外生成，因为上游只提供活动本身，没有其他可独立寻址的内部业务对象。

## 搜索

搜索入口：`gateway.search:com-mambabuilt-ticketmaster-event-pr-182b2725`。

- 查询词作为单个 `keywords` 值传入，不拆词，不解析城市、日期等高级语法。
- 固定 `country_code: "any"` 以覆盖所有国家。
- 默认召回 10 条，最多 50 条；通过 `max_events_per_search` 传给上游。
- 只返回 ID 可构成合法活动引用的结果，正文为单行标题加原始活动行 JSON 摘要。
- 上游需要 Key 和 Apify Token；调用失败时返回 `{ok:false, error:{kind:"api", message}}`。

## 部署

`gateway.yaml` 使用 npm 包通过 stdio 启动，不依赖未说明鉴权方式的远端地址。部署前在网关运行环境中设置：

```bash
export APIFY_TOKEN='<Apify API token>'
export TICKETMASTER_API_KEY='<Ticketmaster Discovery Consumer Key>'
```

- `APIFY_TOKEN`：必填，由 `gateway.yaml` 以 `env:APIFY_TOKEN` 传给 MCP 子进程，用于启动和轮询 Apify Actor。
- `TICKETMASTER_API_KEY`：必填，由适配器读取后作为工具参数 `api_key` 传给上游 Actor，再转发给 Ticketmaster Discovery API。该值不写入地址、链接或日志。
- 未设置 `TICKETMASTER_API_KEY` 时，解析和搜索返回 `OBJECT_AUTH_REQUIRED` 或搜索错误，不把凭据缺失伪装成空结果。
- 上游工具超时按 Actor 最长运行时间加轮询余量设置为 1920000 毫秒；实际耗时会受 Apify 排队和 Actor 运行时间影响。
- Apify 按活动行等计费，Ticketmaster Consumer Key 从 developer.ticketmaster.com 免费申请；费用由部署者的 Apify 账户承担。

## 凭据要求与未实测说明

- 上游没有无凭据即可读取活动数据的真实示例。文档明确说明：没有 Ticketmaster API Key 时 Actor 只写入一条免费汇总行，不读取活动；没有 Apify Token 时工具调用直接报错。
- 本次未使用真实 `APIFY_TOKEN` 或 `TICKETMASTER_API_KEY` 做在线实测，示例地址仅依据文档中的活动 ID 格式。
- 节选未给出工具返回的完整 JSON 包装和活动行全部字段名。实现按文档期望 JSON 行数组，兼容 `structuredContent` 或文本 JSON，兼容 `rows/items/events/results/data` 容器，并用 `event_id/eventId/ticketmaster_event_id/id` 识别活动 ID；上线前应对实际返回做一次校验。若返回纯文本摘要而非 JSON 行，适配器会报“无法解析”，不会把错误文本当作活动。
- 活动存在但 Ticketmaster 未给出票价区间时，活动仍可解析，价格字段缺失；没有匹配活动行时返回 `OBJECT_NOT_FOUND`。
