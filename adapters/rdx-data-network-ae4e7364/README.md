# RDX Data Network 适配器

## 上游

- 适配器 ID：`rdx-data-network-ae4e7364`
- 上游项目：`dautonb/rdx-data-mcp`，PyPI 包 `rdx-data-mcp` 2.6.0
- 托管 MCP 地址：`https://mcp.rdxdata.xyz/mcp`（Streamable HTTP）
- 本适配器只读，不调用任何写操作。

## 部署

`gateway.yaml` 通过远程 HTTP 连接托管 MCP，并为两个原生工具分别绑定实例：

- `rdx_catalog_free` → `list_rdx_catalog`
- `rdx_crypto_pulse` → `get_crypto_market_pulse`

`index.mjs` 只通过 `ctx.mcp.call` 访问上述实例，不直接访问 HTTP 地址。上游返回的 `structuredContent` 优先作为对象数据；缺失时尝试解析首个文本内容。上游错误、空数据或无法解析的数据会抛出异常，认证或支付类错误会标记为 `OBJECT_AUTH_REQUIRED`。

## 凭据要求

- `catalog` 对象调用免费的 `list_rdx_catalog`，无需凭据。
- `crypto` 对象调用 `get_crypto_market_pulse`，需要预付 RDX API Key。部署时设置环境变量 `RDX_API_KEY`，网关会以 `X-API-Key` 请求头发送。不要写入真实密钥。
- 托管服务在本适配器中仅使用 API Key 方式；未接入 x402 钱包或 Skyfire。缺少密钥、密钥无效、余额不足或上游返回 401/402/403 时，读取会失败并尽可能返回 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

- `rdx-data-network-ae4e7364@catalog=all`：读取完整免费目录，无需凭据，可作为公开动态数据示例。
- `rdx-data-network-ae4e7364@crypto=pulse`：读取 BTC/ETH/SOL 价格、恐惧与贪婪指数和市值占比，需要 `RDX_API_KEY`。

未提供搜索能力，因为现有材料没有给出目录条目的稳定 ID 与可验证的检索字段，无法可靠生成逐条引用。

## 未实测情况

本适配器未在真实网关或真实上游上实测。上游返回结构、字段名和错误文本未在任务材料中完整给出，因此对象 Schema 保持为通用对象，数据按上游响应透传；若上游实际返回数组、错误包装或字段变化，适配器会报错而不会伪造数据。`get_crypto_market_pulse` 的上游文档提到 Skyfire KYA 可能免费，但本适配器未使用该支付路径。
