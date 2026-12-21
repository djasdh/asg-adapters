# MarketTrace Crypto ASG 适配器

适配器 ID：`markettrace-crypto-da78f8e2`。

## 上游

- 名称：MarketTrace Crypto MCP（官方注册名 `ai.markettrace/agent-feed`）
- 版本：1.19.1
- 仓库：https://github.com/MarketTrace/markettrace-agent-feed
- 地址：`https://api.markettrace.ai/mcp`
- 协议：Streamable HTTP MCP
- 文档：https://markettrace.ai/agents

本适配器只通过 `ctx.mcp.call` 调用上游只读工具，不调用任何写操作。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. 使用 `gateway.yaml` 中的配置启动网关。
3. 设置环境变量 `MARKETTRACE_BEARER`。该值是网关发送给上游的完整 `Authorization` 头内容，通常应为 `Bearer <OAuth access token>`。
4. 启动后可通过对象地址或搜索访问工具手册。

`gateway.yaml` 只绑定上游 `help` 工具，来源键为 `markettrace_crypto_da78f8e2_help`，并设置 `adapter_only: true`。

## 凭据要求

上游托管端使用 OAuth，不使用 API Key。已提供的桥接说明表明：`tools/call` 需要 `MARKETTRACE_BEARER`，没有该值时不会返回数据，只会返回授权提示。

- 未设置或设置无效的 `MARKETTRACE_BEARER`：读取手册会返回上游授权错误，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。
- 该适配器不实现 OAuth 登录流程；需要先由外部流程取得访问令牌并写入环境变量。
- `MARKETTRACE_BEARER` 不是本适配器签发或保存的凭据，本文档不包含任何实际令牌。

## 已实现对象：book

地址格式：

```text
markettrace-crypto-da78f8e2@book=<上游工具名>
```

示例：

```text
markettrace-crypto-da78f8e2@book=get_market_state
markettrace-crypto-da78f8e2@book=get_open_interest
markettrace-crypto-da78f8e2@book=list_alerts
```

解析时先校验工具名是否在已知的上游工具清单中，再调用：

```json
{"tool": "<上游工具名>"}
```

返回对象为：

```json
{
  "tool": "get_market_state",
  "manual": "help 返回的完整手册文本"
}
```

手册文本来自上游 `help` 的真实响应，不是本地编造的说明。

## 搜索能力

搜索只覆盖 MarketTrace 上游工具手册。它按工具名和功能关键词匹配已知工具，再调用上游 `help` 读取匹配项的实际手册，返回 `book` 对象引用。搜索不会返回行情数据。

示例查询：`open interest`、`funding percentile`、`liquidation cascades`、`预警日志`。

每次搜索最多读取 5 个上游手册，返回文本会压缩为单行。

## 为什么没有行情数据对象

提供的材料只明确给出了工具名称、用途和 `help` 的参数 `tool`，但没有给出 `get_market_state`、`get_open_interest`、`get_ohlcv`、`get_alert` 等数据工具的参数 Schema、必填项、符号枚举或响应字段结构。上游又要求 OAuth，材料中没有可无凭据读取的公开动态数据示例。

为避免猜测参数名、伪造 ID 或把空壳当作行情数据，本适配器没有声明 `crypto`、`alert`、`feed`、`profile` 等对象。工具手册中的写操作工具也仅提供只读手册检索，不会被调用。

## 未实测情况

- 当前没有可用的 MarketTrace OAuth 访问令牌，因此没有实际调用上游 `help` 或任何数据工具。
- 未验证 `https://api.markettrace.ai/mcp` 在仅配置 `Authorization: env:MARKETTRACE_BEARER` 时是否能完成网关所需的 HTTP 握手；若上游要求完整 OAuth 流程或额外请求头，需要调整网关或先通过外部流程取得令牌。
- 未验证 `help` 的响应一定位于 MCP `content[].text` 或 `structuredContent`；代码兼容这两种常见形式，但真实响应格式仍需接入后确认。
- 未验证授权错误文本的具体措辞；适配器按 `oauth`、`unauthorized`、`authentication`、`bearer`、`sign-in`、`401` 等关键词映射为 `OBJECT_AUTH_REQUIRED`。
- 搜索排序基于材料中的工具描述和本地关键词，未验证上游 `help` 对所有匹配项都能成功返回手册。
- 未实现任何行情、清算、预警日志或导出数据的读取；这些能力需要在获得完整参数 Schema 和真实响应样例后再扩展。
