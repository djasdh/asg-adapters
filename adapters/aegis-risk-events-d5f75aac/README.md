# AEGIS 风险事件适配器

适配器 ID：`aegis-risk-events-d5f75aac`

## 上游

- 名称：AEGIS Risk Events MCP
- 仓库：`inttech-solutions/events-mcp`（登记版本 `1.0.2`，修订 `4ca6c8da3190c11e6d2c4b95aab0dbad5a3fd60d`）
- 地址：`https://mcp.int-tech.solutions`
- 传输：Streamable HTTP，只读 MCP 服务
- 数据：从新闻中抽取的安全风险事件，涵盖抗议、罢工、犯罪、恐怖主义、事故、自然灾害、政治动荡等；每条事件含日期、地点、类别、重要性、描述和来源链接。

## 凭据要求

上游要求登录后才能使用，支持控制台 OAuth 或 API Key。本适配器在网关中通过 API Key 方式访问：

```bash
export AEGIS_API_KEY='Bearer <你的 AEGIS API Key>'
```

`gateway.yaml` 使用 `Authorization: "env:AEGIS_API_KEY"`，网关会将环境变量值原样作为请求头，因此变量值需包含 `Bearer ` 前缀。API Key 可在 `https://console.int-tech.solutions` 创建；不要写入仓库或配置文件。OAuth 适合支持交互登录的 MCP 客户端，本网关配置不实现 OAuth 流程。

## 部署

1. 在网关环境中设置 `AEGIS_API_KEY`。
2. 加载 `gateway.yaml`，其中绑定了两个上游原生工具：`search_events` 与 `get_event`。
3. 启用扩展 `aegis-risk-events-d5f75aac`，入口为 `index.mjs`。

## 能力与对象

- `aegis-risk-events-d5f75aac@event=<event_id>`：通过 `get_event` 读取单个事件完整记录。事件 ID 来自搜索结果。
- `aegis-risk-events-d5f75aac@collection=events?q=<关键词>`：通过 `search_events` 按语义查询事件，返回事件引用列表；上游返回 `next_cursor` 时，通过 `links.next` 提供下一页集合引用。
- 搜索入口 `gateway.search:aegis-risk-events-d5f75aac`：调用 `search_events`，按召回数量读取一页或多页，返回事件引用与单行摘要。

登记信息中的 `news` 和 `place` 没有独立的上游读取工具，它们作为事件记录的组成部分保留在事件数据中，因此未声明为独立对象。

## 已知限制与未实测说明

- 当前环境没有 AEGIS 账号或 API Key，未对上游进行真实调用；适配器未经在线验证。
- 上游文档列出了工具名称和用途，但节选未包含完整输入/输出 Schema。`search_events` 使用文档明确提到的 `query`、`next_cursor` 参数；`get_event` 的 `event_id` 参数名、搜索结果数组字段名和事件 ID 字段名属于按常见响应结构作出的推断，代码对常见字段名做了兼容解析。若实际 Schema 不同，需要按真实响应调整。
- 适配器只使用 `search_events` 与 `get_event`，未调用任何写操作；`event_stats`、`list_categories`、`get_coverage` 未绑定。
- 列表翻页仅实现 `links.next`；上游未提供反向游标，因此不生成 `links.prev`。
- 免费套餐每月 50 credits、最大日期窗口 90 天，其他套餐限制以控制台为准；适配器未绕过上游配额或权限。
- 示例中的 `evt_123` 仅示意事件地址格式，不是可用的真实事件 ID；真实 ID 需通过搜索或集合查询获得。
