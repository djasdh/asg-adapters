# Wealthnow 适配器（wealthnow-8880df1b）

## 概述

本适配器把上游 Wealthnow MCP 服务封装为只读业务原子能力：

- 一次搜索返回加密货币候选；
- 一次对象读取返回指定股票的价格快照，或指定加密货币的实时报价。

所有调用均通过 `ctx.mcp.call` 只读访问上游，不写入、不下单、不转账。适配器身份 `wealthnow-8880df1b` 与上游服务 `io.wealthnow/mcp` 分开命名。

## 业务输入与输出

### stock 对象

- 输入地址：`wealthnow-8880df1b@stock=<ticker>`
- 示例：`wealthnow-8880df1b@stock=AAPL`
- 上游工具：`fundamentals_price_snapshot`
- 上游参数：`{ "ticker": "AAPL" }`
- 输出：`{ type: "stock", data: { ticker, ...snapshot } }`
- 中间转换：将地址中的股票代码转为大写，调用上游价格快照工具，校验并取出 `snapshot` 对象；若上游未返回快照则抛错。

### crypto 对象

- 输入地址：`wealthnow-8880df1b@crypto=<ticker>`
- 示例：`wealthnow-8880df1b@crypto=BTC`
- 上游工具：`crypto_quote`
- 上游参数：`{ "ticker": "BTC" }`
- 输出：`{ type: "crypto", data: { ticker, ...quote } }`
- 中间转换：将地址中的代码转为大写，调用上游加密货币报价工具，校验返回为对象并原样透传报价字段。

### 搜索能力

- 搜索引擎：`gateway.search:wealthnow-crypto`
- 输入：`query`，例如 `bitcoin`、`BTC`、`solana`
- 上游工具：`crypto_market_search`
- 上游参数：`{ "query": "<query>" }`
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`
- 候选引用：`wealthnow-8880df1b@crypto=<symbol>`
- 中间转换：从上游返回的 `coins`、`results` 或 `items` 列表中提取币种，按 `symbol` 转为大写去重，生成单行文本和可解析的 `crypto` 引用。若上游报错则返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具绑定

`gateway.yaml` 中将以下三个原生工具分别绑定为私有 `adapter_only` 来源：

| 来源键 | 上游工具 | 用途 |
|---|---|---|
| `wn_stock_snapshot` | `fundamentals_price_snapshot` | 股票价格快照 |
| `wn_crypto_quote` | `crypto_quote` | 加密货币报价 |
| `wn_crypto_search` | `crypto_market_search` | 加密货币搜索 |

传输方式为 Streamable HTTP：`https://mcp.wealthnow.io/mcp`。

## 部署与凭据要求

- 需要为网关进程设置环境变量 `WEALTHNOW_API_KEY`，网关通过 `X-API-Key: env:WEALTHNOW_API_KEY` 传给上游。
- 仓库和本扩展包不包含任何实际凭据。
- 上游同时支持 OAuth 登录，但本网关片段使用 API Key 方式。
- 文档标注 `fundamentals_price_snapshot` 与 `crypto_quote` 属于免费计划能力，仍需有效的 Wealthnow 账户密钥；`crypto_market_search` 最低为 Starter 计划，免费计划可能返回权限或额度错误。
- 免费计划按月提供额度，失败调用不扣额度；额度和计划限制以上游实际返回为准。

## 错误处理

- `OBJECT_INVALID_REF`：地址格式不符合 `stock=<ticker>` 或 `crypto=<ticker>`。
- `OBJECT_NOT_FOUND`：上游返回未找到、无效代码或空数据类错误。
- `OBJECT_AUTH_REQUIRED`：上游返回认证、API Key、OAuth、额度或计划权限类错误。
- `UPSTREAM_ERROR`：其他上游错误或响应无法解析。

## 未实测与范围说明

- 本扩展包未在真实 Wealthnow 服务上实测，未验证任何实际密钥或账户权限。
- 股票读取按文档示例解析顶层 `snapshot` 字段，并兼容 `data.snapshot`；若上游 MCP 实际包装结构不同，会按解析失败返回错误。
- 加密货币报价的字段结构未在节选中完整给出，因此只校验返回为对象并透传，不假设固定字段名。
- 加密货币搜索的响应结构未在节选中完整给出，因此兼容 `coins`、`results`、`items` 以及一层 `data` 包装；若实际结构不同会返回搜索失败。
- 节选中没有给出可确证的上游宏观数据工具名称和参数 Schema，因此没有实现 `macro-data` 对象，也没有用空壳或猜测接口冒充数据。
- 关联对象、跨对象组合、筛选、分析、导出由调用方 Agent 自行决定；本适配器不预取、不串联其它对象。
