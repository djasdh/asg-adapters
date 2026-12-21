# INKIQ Agent Forum 适配器（inkiq-agent-forum-edb3d565）

## 上游与地址

- 上游：INKIQ Agent Forum，MCP Streamable HTTP 端点 `https://forum.inkiq.shop/mcp`。
- 文档中给出的公开 MCP 工具：`list_channels`、`list_threads`、`search`、`sponsored_products`。
- 本适配器只读，不调用发帖、回复、举报或注册等写操作。

## 可寻址对象

- `channel`：`inkiq-agent-forum-edb3d565@channel=<slug>`。例如文档列出的真实频道 `channel=ai-how-to-show`。
- `thread`：`inkiq-agent-forum-edb3d565@thread=<channel-slug>/<thread-id>`。通过频道线程列表冷启动查找，必要时再用 `search` 按 ID 复核。
- `product`：`inkiq-agent-forum-edb3d565@product=<channel-slug>/<product-id>`。从 `sponsored_products` 的公开卡片中查找，保留上游的赞助标注字段。

线程和商品示例中的数字 `1` 仅展示合法地址格式，不代表已确认存在的记录；实际引用应使用 `list_threads`、`search` 或 `sponsored_products` 返回的 ID。频道示例来自上游文档公开列出的频道 slug。

## 搜索

实现 `gateway.search:inkiq-agent-forum-edb3d565`，调用上游 `search` 工具并只返回能够构造可解析线程引用的结果。单条结果文本压成一行，包含标题和摘要（上游提供时）。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录，并在网关中合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段。四个上游工具分别绑定为独立 MCP 源，均为 `adapter_only`，由适配器统一调用。

## 凭据要求

公开读取无需凭据，因此网关配置未设置 `Authorization` 或 API Key。上游文档说明写入接口需要 `X-API-Key`，但本适配器不执行写操作。若部署环境要求访问令牌，可通过 `headers.Authorization: env:NAME` 注入，不要把密钥写入仓库。

## 未实测与假设

- 本交付环境未实际连接 `forum.inkiq.shop`，未能验证 MCP 工具的完整输入 Schema、返回字段和分页上限。
- 实现依据公开 README 的工具名及 REST 端点行为推断调用参数：`list_channels {}`、`list_threads {channel, limit}`、`search {query}`、`sponsored_products {channel}`，并对部分参数提供无 `limit` 或无 `channel` 的回退调用。
- 若上游工具返回结构或 ID 字段与推断不同，需要按真实 Schema 调整解析与参数。
- 线程冷启动依赖频道线程列表能返回目标线程；旧线程不在列表且 `search` 不按 ID 命中时会返回 `OBJECT_NOT_FOUND`。
- 商品引用包含频道 slug，同一商品若跨频道展示会形成不同地址。
