# CryptoMarkets 交易所公告适配器

## 上游与能力

- 适配器 ID：`cryptomarkets-exchange-listings-and-a18c064a`
- 上游：CryptoMarkets MCP，`https://cryptomarkets.cc/mcp`，Streamable HTTP。
- 使用工具：`crypto_listings`，只读，不调用任何写操作。
- 业务对象：`crypto`，按资产符号聚合近30天的交易所上市、下架、风险提示等公告。
- 搜索：`gateway.search:cryptomarkets-exchange-listings-and-a18c064a`，查询参数为资产符号，例如 `BTC`、`ETH`。

## 对象地址

```text
cryptomarkets-exchange-listings-and-a18c064a@crypto=BTC
cryptomarkets-exchange-listings-and-a18c064a@crypto=ETH
```

地址中的资产符号会规范化为大写。解析对象时直接调用 `crypto_listings` 的 `asset` 过滤参数，不依赖此前的搜索、工具列表或会话。读取结果为空时返回 `OBJECT_NOT_FOUND`，地址格式错误时返回 `OBJECT_INVALID_REF`。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入网关扩展目录并重新加载配置。`gateway.yaml` 已声明远端 MCP 传输、`crypto_listings` 工具绑定以及扩展所需的 `mcp_sources`。

## 凭据要求

无需凭据。默认使用 CryptoMarkets 开放数据，未配置 API Key。若之后需要更新鲜的数据，可在网关中改用上游包 `cryptomarkets-mcp@1.1.0` 的 stdio 传输，并通过 `env:CRYPTOMARKETS_API_KEY` 注入可选的免费密钥；当前交付未启用该方式，也未写入任何实际密钥。

## 未实测说明

本适配器未对线上端点进行实际调用验证。工具名称、远端地址、无需凭据以及 `asset` 过滤参数来自所给文档；`crypto_listings` 的完整输入输出 Schema 和真实响应字段未在材料中给出。实现按 MCP 响应常见形式解析 `structuredContent` 或文本 JSON，并从 `items`（或结果中唯一的数组字段）提取公告记录；搜索摘要会展示记录中的标量字段。若线上实际响应结构不同，需要依据真实 Schema 调整解析与字段映射。
