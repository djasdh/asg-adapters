# cryptofeed402-92997296

## 身份与上游

- 适配器 ID：`cryptofeed402-92997296`，与上游注册名分开。
- 上游注册名：`site.cryptofeed402/feed`，名称 `cryptofeed402`，版本 `1.10.0`。
- 上游仓库：`https://github.com/stovepipes55-jpg/-cryptofeed402-mcp-`。
- 远端 MCP 地址：`https://cryptofeed402.site/mcp`，Streamable HTTP。
- 上游定位：面向代理的 Hyperliquid 永续合约资金费率、未平仓量、预检与新闻情绪数据；按次以 Base 网络 USDC 通过 x402 付费。

## 提供的对象

| 对象类型 | 引用地址 | 上游工具 | 数据说明 |
|---|---|---|---|
| `news` | `cryptofeed402-92997296@news=sample` | `get_sample_brief` | 上一期简报的精简样本，上游文档标注 `sample: true`。 |
| `feed` | `cryptofeed402-92997296@feed=market` | `get_teaser` | 免费市场摘要，包含 Hyperliquid 极端资金费率（按 8 小时等效口径）以及 BTC、ETH、SOL 行情与 24 小时涨跌。 |

仅这两个地址可解析；其他地址抛出 `OBJECT_INVALID_REF`。上游调用失败或返回错误结果时抛出异常，不将错误内容包装成业务对象。

## 未提供的能力

- 上游文档没有描述可按关键词检索的工具或查询参数，因此本适配器不提供搜索能力。
- `get_pricing` 虽然免费，但返回的是价格与收款信息，不属于 `news` 或 `feed` 业务对象，未暴露。
- `get_price`、`get_extreme_funding`、`get_latest_brief`、`get_history` 为付费工具，只返回 x402 支付要求与后续 URL，不直接返回业务数据，本适配器不调用。
- 仅使用只读工具，不执行写操作，也不代用户完成 x402 支付。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入网关的扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 两个实例及 `extensions.cryptofeed402-92997296` 合并到网关配置。
3. 重启或重新加载网关，并确保网关能够访问 `https://cryptofeed402.site/mcp`。

网关通过远端 MCP 调用上游，不需要安装 `cryptofeed402-mcp` npm 包。两个工具各有独立绑定的实例，超时为 30 秒。

## 凭据要求

- 访问远端 MCP 以及调用 `get_teaser`、`get_sample_brief` 不需要 API 密钥或其他凭据。
- 本适配器不包含钱包私钥，不处理 x402 支付，也不读取或写入任何凭据。
- `gateway.yaml` 中未配置认证头，未使用环境变量占位符。

## 未实测情况

- 本实现依据上游仓库 README、`package.json` 与注册表元数据编写，未使用真实凭据，也未对线上服务执行端到端实测。
- 上游未提供免费工具响应的完整 JSON Schema。适配器优先读取 MCP 的 `structuredContent`，其次解析文本内容中的 JSON；若上游只返回纯文本，则返回 `{ "text": "..." }`。因此对象 Schema 仅声明为对象，未虚构字段。
- 两个免费工具均无入参，因此适配器地址只编码对象语义，不包含上游未支持的筛选参数。
