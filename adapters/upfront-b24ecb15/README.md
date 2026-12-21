# UPFRONT 适配器

- 适配器 ID：`upfront-b24ecb15`
- 上游：UPFRONT（MCP Registry：`tickets.upfront/upfront`）
- 服务地址：`https://api.upfront.tickets/mcp`
- 传输方式：Streamable HTTP，网关配置中使用 `type: http`
- 上游版本：`1.1.0`

## 部署

将 `asg-extension.json`、`index.mjs` 放入网关的扩展目录，并把 `gateway.yaml` 中的 `search.sources` 与 `extensions.upfront-b24ecb15` 合并到网关配置。`index.mjs` 为单文件 ESM，无第三方依赖，不需要安装 npm 包。

## 凭据要求

UPFRONT 的 MCP 服务公开可用，无需账号、Key 或登录即可读取活动、报价、场馆指南和场馆布局。免费 API Key 仅用于提高限额，不是本适配器的必需配置。如需使用 Key，应由部署方在网关层为上游传输附加 `Authorization: Bearer <Key>`，并通过环境变量注入；仓库与配置中不包含任何实际凭据。

本适配器只读，未绑定 `report_fact` 或其他写操作工具。

## 对象

| 类型 | 引用示例 | 读取方式 |
| --- | --- | --- |
| `event` | `upfront-b24ecb15@event=Knicks` | 优先用 `compare_prices` 读取活动及全包报价；失败时用 `find_events` 将名称解析为活动标识后重试 |
| `venue` | `upfront-b24ecb15@venue=MetLife%20Stadium` | `venue_info` 读取场馆指南；并行尝试 `get_venue_layout`，成功则作为 `layout` 附加 |

`event` 的稳定引用应使用搜索返回的活动标识。示例中的 `Knicks`、`Olivia Rodrigo` 是公开说明中出现过的可检索名称，不是伪造 ID；名称引用用于冷启动，会解析到最匹配或最早的一场活动。`venue` 示例使用公开说明中的真实场馆名称。

`compare_prices` 返回的报价列表内嵌在 `event.data.prices` 或 `event.data.listings` 中，不单独声明 `price` 或 `ticket` 对象，因为现有材料没有给出可独立取回的稳定票档标识。`event` 关联的场馆通过顶层 `links.venue` 暴露为可解析的 `venue` 引用。

## 搜索

搜索入口 ID 为 `gateway.search:upfront-b24ecb15`。它将查询词连同召回数量传给 `find_events`，把返回的活动转成单行文本结果，并生成可解析的 `upfront-b24ecb15@event=...` 引用。结果文本尽量附带日期、场馆、最低全包价和上游给出的活动链接。

## 未实测说明

本适配器未在真实网关上做端到端实测。工具入参名称依据上游公开说明推断：`find_events` 使用 `query`、`limit`，`compare_prices` 使用 `event_id`，`venue_info` 与 `get_venue_layout` 使用 `venue`。响应解析对常见字段名做了兼容，但仍以上游实际返回为准；若上游调整参数或响应结构，需要同步调整实现。
