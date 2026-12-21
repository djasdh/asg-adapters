# OptimistFi 单源适配器

## 上游与身份

- 上游平台：OptimistFi MCP
- 上游仓库：`OptimistFi/optimistfi-mcp`
- 上游版本：`1.30.2`
- 上游地址：`https://mcp.optimistfi.com/mcp`
- 传输方式：Streamable HTTP
- 适配器 ID：`optimistfi-2115f945`
- 适配器版本：`0.1.0`
- 服务形态：MCP 单源适配器，只读

Adapter ID 是网关中的适配器身份；OptimistFi 及其 MCP 地址是上游平台身份，两者不作混用。

## 对象与上游工具

| 对象类型 | 地址格式 | 示例 | 上游读取方式 |
|---|---|---|---|
| `news` | `news=<latest\|slug>` | `optimistfi-2115f945@news=latest` | 调用 `get_perps_desk`，从报道列表中读取最新一篇或按 slug、ID、URL 末段匹配具体报道 |
| `venue` | `venue=<slug>` | `optimistfi-2115f945@venue=hyperliquid` | 调用 `get_perps_market`，按场所标识提取场所信息及其相关市场记录 |
| `stock` | `stock=<ticker>` | `optimistfi-2115f945@stock=AAPL` | 调用 `get_thesis`，传入 `ticker`，读取该股票的投资论点研究 |

对象解析不依赖此前调用、工具列表、会话或搜索缓存。每次 `resolve` 都通过 `ctx.mcp.call` 直接读取上游。

## 凭据与部署

- 已知上游远端服务无需 API Key 或账户，`gateway.yaml` 未配置认证头。
- 如未来上游启用访问控制，网关可通过环境变量注入认证头，不要把密钥写入仓库或清单。
- 将 `gateway.yaml` 片段合并到网关配置；三个原生工具分别绑定到独立实例，并全部归入扩展 `optimistfi-2115f945` 的 `mcp_sources`。
- 三个绑定均为 `adapter_only`，不直接作为通用搜索源暴露。
- 当前未提供搜索入口：证据未给出可核验的搜索工具输入 Schema，因此不猜测查询参数，也不生成搜索能力。

## 实现约束

- 仅通过 `ctx.mcp.call` 调用上游工具。
- 不调用任何写操作。
- 上游 MCP 错误、空响应或非 JSON 文本会作为错误抛出，不会被伪装成业务对象。
- `news=latest` 依赖上游按最新优先返回报道；`news=<slug>` 支持匹配上游记录中的 slug、ID 或链接末段。
- `venue` 会优先读取响应中的场所元数据；若只有市场记录，则返回按场所标识过滤后的市场数组。
- 未构造无法解析的跨对象链接。

## 未实测与假设

本次未联网调用 OptimistFi MCP，也没有获得各工具完整输入 JSON Schema。以下调用契约依据所给 README 的工具描述实现，需在部署环境实测确认：

- `get_perps_desk` 与 `get_perps_market` 可按无参数调用读取新闻室和全市场数据。
- `get_thesis` 接受名为 `ticker` 的参数。
- `get_perps_desk` 的响应包含 `stories`、`news`、`articles`、`posts` 或 `items` 数组；实际若嵌套在更深层字段，需要调整新闻列表定位逻辑。
- `get_perps_market` 的市场记录使用 `venue`、`exchange`、`platform` 等字段标识交易场所；实际字段不同则需调整场所匹配逻辑。
- 若上游对上述工具要求不同参数名或额外必填参数，当前适配器会返回上游错误，不会伪造数据。
