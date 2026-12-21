# Bullrun 全球股票与 UCITS ETF 研究适配器

## 上游与地址

- 适配器 ID：`bullrun-global-stock-ucits-etf-resea-7e2b0b0d`
- 上游：Bullrun，注册表标识 `org.bull-run/bullrun`，MCP 服务 `https://mcp.bull-run.org/mcp`
- 上游仓库：`https://github.com/ferinator/bullrun-mcp`
- 本适配器使用的公开研究端点：`https://mcp.bull-run.org/research/mcp`
- 上游文档说明完整目录 `/mcp` 含账户工具，账户工具需要 OAuth；研究端点仅列出无需登录的只读研究工具。因此这里固定使用 `/research/mcp`，不接入账户、组合、保存或草稿类工具。

## 对象与地址

本适配器只读，声明两个可独立寻址的业务对象：

| 对象 | 地址格式 | 说明 |
| --- | --- | --- |
| 全球股票 | `bullrun-global-stock-ucits-etf-resea-7e2b0b0d@stock=<ticker>` | 按上游股票记录中的 ticker 精确定位，例如 `...@stock=AAPL` |
| UCITS ETF | `bullrun-global-stock-ucits-etf-resea-7e2b0b0d@etf=<ISIN>` | 按上游 ETF 记录中的 ISIN 精确定位，例如 `...@etf=IE00B5BMR087` |

已知引用可直接 `resolve`，不需要先执行搜索。`resolve` 在内部调用 `search_stocks` 或 `search_etfs`，再按 ticker 或 ISIN 精确匹配；找不到时返回 `OBJECT_NOT_FOUND`。对象数据是上游搜索返回的原始记录，不补造缺失字段，也不把搜索摘要改写成基本面数据。

## 搜索能力

搜索入口 `gateway.search:bullrun-global-stock-ucits-etf-resea-7e2b0b0d` 同时查找股票和 ETF：

- 股票：调用 `search_stocks`，仅对包含 ticker 或 symbol 的记录生成 `stock=` 引用。
- ETF：调用 `search_etfs`，仅对包含 ISIN 的记录生成 `etf=` 引用。
- 每次搜索可能消耗两次上游成功调用；结果文本压缩为单行，避免被拆成多个候选。
- `recallLimit` 在适配器内截断最终结果，不向上游传递未在材料中确认的参数。

## 凭据与额度

公开研究不需要 API Key、Bullrun 账号或 `Authorization` 请求头，`gateway.yaml` 中也没有密钥占位。上游文档说明免费额度为每个免费账号或匿名网络每滚动 24 小时 500 次成功工具调用，公开、研究和 OAuth 端点共享额度；失败调用不消耗额度。访问量过大或节奏受限时上游可能要求等待。需要登录的账户、组合、保存研究、生成草稿等能力不在本适配器范围内。

## 部署

`gateway.yaml` 直接使用远端 Streamable HTTP 地址 `https://mcp.bull-run.org/research/mcp`，两个原生工具各绑定一个 MCP 实例，均设置 `adapter_only: true`，由扩展 `bullrun-global-stock-ucits-etf-resea-7e2b0b0d` 引用。不需要 `npx`、本地包、stdio 进程或环境变量。部署时只需将片段合并进网关配置并加载本适配器。

## 未覆盖与未实测

- 材料只列出了工具名称和工作流分类，未给出价格历史、新闻、财务历史、同行、风险、ETF 快照、持仓或重叠分析等工具的完整参数与响应 Schema，因此没有接入这些工具，也没有猜测它们的参数。
- 材料节选未包含 `search_stocks`、`search_etfs` 的完整 inputSchema 和 outputSchema。实现以 `query` 作为最小查询参数，并兼容 `results`、`items`、`stocks`、`etfs` 及一层 `data`/`result` 包装中的数组；若真实 Schema 不同，应按真实 Schema 调整。
- 本适配器在交付环境中未连接线上端点实测，未验证匿名调用、额度耗尽、限流等待、无结果响应以及上游返回字段的实际大小写。所有失败路径均抛错或返回 `ok: false`，不会用空壳数据或伪造 ID 代替上游结果。
