# Viventii 活动、休闲、地点与票务适配器

适配器 ID：`viventii-events-leisure-pois-tickets-1176e02f`

## 上游

- 名称：Viventii Events, Leisure, POIs, Tickets & Ticket Resale
- 上游 MCP 名称：`io.github.borsty2103/viventii-mcp`
- 仓库：https://github.com/borsty2103/viventii-mcp
- 托管端点：`https://viventii.com/api/mcp`
- 文档中给出的版本：`3.3.0`
- 站点：https://viventii.com

本适配器只调用上游公开描述中列出的只读发现工具：

| 网关 source 键 | 上游工具 | 用途 |
| --- | --- | --- |
| `viventii_details` | `get_event_details` | 读取活动或地点详情 |
| `viventii_event_tickets` | `get_event_tickets` | 读取活动票档与票务信息 |
| `viventii_discover` | `discover_what_to_do` | 自然语言发现活动或休闲地点 |

不调用任何票务购买、预订、组织者写入或账户修改工具。

## 对象与引用

对象地址由网关按第一个 `@` 分发，适配器收到的地址形如 `event=<id>`、`place=<id>`、`ticket=<event-id>`。对外完整引用带有适配器前缀。

- `event`：公开活动。转发到 `get_event_details`，返回上游活动对象。
- `place`：永久地点、场馆或兴趣点。同样转发到 `get_event_details`，返回地点对象。
- `ticket`：某个活动的票务信息，引用中的 ID 是该活动的原生 ID。转发到 `get_event_tickets`，并返回指向所属活动的 `links.event`。

原生 ID 在 URL 中做 `encodeURIComponent` 编码，解析时解码。适配器不生成、不猜测、不补造上游 ID。空 ID、非法编码、控制字符和超长 ID 会被拒绝。

示例格式：

```text
viventii-events-leisure-pois-tickets-1176e02f@event=7d3f9a2c-4b1e-4c8a-9f6d-2e5b8c1a0d47
viventii-events-leisure-pois-tickets-1176e02f@place=c2a6e8f0-1b3d-4f5a-8e7c-9d0b2a4c6e81
viventii-events-leisure-pois-tickets-1176e02f@ticket=7d3f9a2c-4b1e-4c8a-9f6d-2e5b8c1a0d47
```

## 搜索

`provides: ["search"]` 暴露引擎 `gateway.search:viventii-events-leisure-pois-tickets-1176e02f`。

搜索把用户查询传给 `discover_what_to_do`，从上游响应中的活动、地点、推荐等数组读取带原生 ID 和标题的条目，再转换成完整对象引用。没有稳定 ID 的条目会被忽略，避免输出不可解析的引用。结果文本压成单行，最多返回 `recallLimit` 条，默认 8 条、最大 20 条。查询为空或上游失败时返回 `ok: false` 及错误说明。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 网关的扩展目录并重载网关。
2. 三个上游工具均通过远端 Streamable HTTP 访问 `https://viventii.com/api/mcp`，不需要本地安装 Node 包，也不需要启动本地子进程。
3. `gateway.yaml` 为每个原生工具分别声明一个 `mcp` source，并全部绑定到本扩展的 `mcp_sources`。
4. 需要 Node.js 18 或更高版本运行单文件 ESM 入口。

## 凭据要求

公开的 `get_event_details`、`get_event_tickets`、`discover_what_to_do` 在提供的上游说明中属于无需登录的公共发现能力，因此配置未添加认证头。代码中没有凭据。

上游另有需要 `VIVENTII_API_KEY` 的组织者模式，以及可带用户令牌的私有工具；它们不在本次绑定范围内，本适配器也不读取 `get_my_saved_events` 或私有活动。如果上游以后对公共端点增加认证要求，读取会返回带 `OBJECT_AUTH_REQUIRED` 的错误。

## 未实测情况

- 本交付未在运行中的 ASG 网关上做在线调用实测，只按提供的 MCP 清单、README 和工具描述实现。
- 提供的节选没有包含各工具的完整输入、输出 JSON Schema。实现按文档语义采用 `get_event_details({ id })`、`get_event_tickets({ eventId })`、`discover_what_to_do({ query })`；部署前应使用上游 `https://viventii.com/api/mcp/openapi.json` 或实际工具 Schema 核对参数名与返回结构。
- 节选未给出可直接验证存在的活动、地点或票务 ID；清单和上文中的 UUID 只用于展示引用格式，不能视为已验证存在的数据。实际使用时请从搜索结果返回的引用发起读取。
- 输出解析兼容 `structuredContent` 和 JSON 文本内容；如果上游实际返回其他包装层级，适配器会保留可读取的对象或在缺少对象时抛出 `OBJECT_NOT_FOUND`，不会把工具错误当成业务对象。
- 搜索结果的字段抽取覆盖常见数组位置和常见 ID、标题、日期、城市、场地字段；若上游实际输出的结构不在覆盖范围内，搜索可能返回空结果，需要根据真实响应调整字段映射。
