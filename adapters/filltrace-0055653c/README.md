# Filltrace 单源适配器（filltrace-0055653c）

## 上游与地址

- 上游服务器：Filltrace，MCP 名称 `com.citedcart.filltrace/filltrace`，服务器版本 `1.0.2`。
- 上游仓库：<https://github.com/edtool79-collab/filltrace-mcp>，固定提交 `b03fcee47b6486d73d83a334e6fb73f450d66c06`。
- 托管 MCP 地址：`https://filltrace.citedcart.com/mcp`，传输方式为 Streamable HTTP。
- 公开 npm 包：`filltrace-mcp@1.0.0`，需要 Node.js 22 或更高版本；本地运行可用 `npx -y filltrace-mcp@1.0.0`。
- 上游定位为只读的 Polymarket 研究工具，提供市场搜索、结算规则、盘口深度、费用与执行成本估算、价格上限检查和分享链接。

本适配器只绑定并调用以下原生工具：

| 适配器能力 | 绑定源 | 上游工具 |
|---|---|---|
| 市场搜索 | `filltrace_search_markets` | `search_markets` |
| `book` 对象 | `filltrace_inspect_depth` | `inspect_depth` |
| `order` 对象 | `filltrace_audit_execution_cost` | `audit_execution_cost` |
| `price` 对象 | `filltrace_review_price_limit` | `review_price_limit` |

未绑定 `market_rules`、`compare_execution`、`create_share_link`，也没有任何写操作、下单、签名或钱包调用。

## 部署

1. 将 `asg-extension.json` 保存为扩展清单，将 `index.mjs` 与清单放在同一目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions.filltrace-0055653c` 合并到网关配置。
3. 网关会为四个绑定源分别启动到上游托管 MCP 的 HTTP 连接；不需要本地安装 npm 包。
4. 清单声明了 `provides: ["search"]` 和搜索入口 `gateway.search:filltrace-0055653c`，入口由 `index.mjs` 中的 `engine` 导出。

若部署环境无法访问托管地址，可改用上游文档给出的本地 stdio 包，但本交付的 `gateway.yaml` 使用托管 HTTP 地址。

## 凭据要求

上游托管端按公开文档无需 API Key、钱包或登录即可连接。本适配器的网关配置不包含任何密钥、请求头或 `env:` 占位符；如部署平台另有出站网络限制或地区限制，需要由部署方自行放行。npm 本地模式同样不需要本项目提供凭据。

## 对象与地址

地址均以 `filltrace@` 开头，网关传入 `resolve` 的部分是 `@` 之后的内容。

- `filltrace@book=<marketId>:<outcomeIndex>`
  - 读取指定市场、指定结果方向（`0` 或 `1`）的盘口深度快照。
  - 调用 `inspect_depth`，传入 `market_id` 与 `outcome_index`。
- `filltrace@order=<marketId>:<outcomeIndex>:<BUY|SELL>:<shares>`
  - 估算指定方向、指定股数的立即成交成本。
  - 调用 `audit_execution_cost`，传入 `market_id`、`outcome_index`、`side`、`shares`。
  - 这里的 `order` 是模拟成本估算对象，不是可提交订单，也不表示已创建或已成交订单。
- `filltrace@price=<marketId>:<outcomeIndex>:<shares>:<limitPrice>`
  - 检查买入价格上限，`limitPrice` 为每股 pUSD，范围大于 0 且小于 1。
  - 调用 `review_price_limit`，传入 `market_id`、`outcome_index`、`shares`、`limit_price`；仅表达买入上限检查。
- 搜索入口调用 `search_markets`，使用 `query` 与 `limit`（1 至 20）。每条结果生成指向该市场 `outcome 0` 盘口的 `book` 引用；盘口文本为单行。

清单中的示例 `market_id` 是格式占位符，不是真实市场 ID，也不声称能直接读取到数据。真实引用应从搜索结果取得市场标识，或由用户提供上游确认存在的市场标识后替换。例如搜索返回标识 `abc123` 时，可读取 `filltrace-0055653c@book=abc123:0`（网关完整地址），或将该标识用于 `order`、`price` 引用。另一个结果方向可手动将末尾的 `:0` 改为 `:1`。

## 解析与错误

- 优先读取 MCP 的 `structuredContent`；若为空，则读取文本内容并尝试按 JSON 解析，非 JSON 文本作为对象中的 `text` 字段保留。
- 上游返回 `isError` 时抛出错误；错误文本包含未找到、未知市场或无效结果方向时标记为 `OBJECT_NOT_FOUND`，其余标记为 `UPSTREAM_ERROR`。
- 地址语法错误标记为 `OBJECT_INVALID_REF`，空响应或无法识别的搜索响应标记为 `UPSTREAM_INVALID_RESPONSE`。
- 搜索失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不会把工具错误包装成搜索结果。

## 未实测与边界

- 本次交付未向托管端或 npm 包发起真实调用，未验证当前网络可达性、具体市场 ID、实时盘口、价格或响应字段值。
- 任务材料只包含工具名称、用途说明和 README 节选，没有提供完整的输入 Schema 或响应 Schema。适配器按文档语义使用 `market_id`、`outcome_index`、`side`、`shares`、`limit_price`、`query`、`limit` 作为参数名，并按常见字段名提取搜索结果数组与市场标识；这些参数名和字段路径未经实测，若上游实际 Schema 不同，需要在部署前按真实 Schema 调整。
- 搜索解析兼容 `structuredContent` 下的数组，以及 `markets`、`results`、`items`、`data` 等数组字段或其内部 `items`；若上游返回其他结构，会明确报错而不是伪造结果。
- 不解析或编造对象之间的业务链接，因此对象响应不包含 `links`；搜索引用只指向可独立读取的 `book` 对象。
- 上游说明盘口快照超过 30 秒即应视为过期，且流动性可能立即变化；适配器不缓存、不刷新历史快照。
- `price` 对象只覆盖文档所述的买入价格上限，不覆盖卖出；`order` 不包含被动挂单比较或托管端专有的 `builder_preview` 模拟。
- 所有市场文本均来自上游公开数据，应视为不可信内容；搜索词会发送给上游及其公开数据提供方。
