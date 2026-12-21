# Can I Pay With Crypto? 单源适配器

## 上游

- 来源：`RozoAI/can-i-pay-with-crypto`，修订 `b9fd70a37633cc90ca19b5a5e89ae18dc88e6ed1`。
- 服务名称：`io.github.RozoAI/can-i-pay-with-crypto`。
- MCP 地址：`https://compatibility.rozo.ai/mcp`，远程 Streamable HTTP。
- 上游说明列出两个只读工具：`check_payment_support` 和 `find_merchants`。适配器只调用这两个工具，不执行结账、下单、签名、转账或任何写操作。

## 对象与地址

- `store=<merchant>`：按裸域名或商户名称查询支付支持证据，可选查询参数为 `asset`、`network`、`product`、`country`。例如：`can-i-pay-with-crypto-822723e9@store=porkbun.com?asset=USDC`。解析器会拒绝带路径或 `://` 的输入，避免把完整私有 URL 当作商户标识。
- `crypto=<asset>`：按资产查询商户目录，可选查询参数为 `network`、`product`、`country`。例如：`can-i-pay-with-crypto-822723e9@crypto=BTC`。资产条目本身不代表某个网络已获支持，结论应结合上游返回的来源、适用范围、复查日期和过期状态。
- 证据与复查日期保留在上游响应中，不单独伪造 `review` 地址，因为已知文档未提供按证据 ID 独立读取的工具。
- 未提供自由文本搜索入口：已知证据只说明存在按资产、网络、产品、国家等过滤的查询，未给出可确认的自由文本参数 Schema。

## 部署

将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。每个上游原生工具单独绑定一个 `adapter_only` 实例，两个实例都通过 HTTP 指向同一 MCP 地址，超时为 30 秒。插件入口为 `index.mjs`，对象类型为 `store` 和 `crypto`。

## 凭据要求

上游 README 明确说明无需 API key、钱包、账户或本地服务，因此配置中没有 `env:` 密钥占位，也没有实际凭据。该服务是公开托管服务，其可用性和访问政策可能由上游调整。

## 解析与错误

- 优先读取 MCP 返回的 `structuredContent`；若不存在，则解析文本内容中的 JSON；若文本不是 JSON，则作为 `{ text }` 返回，保留上游原文。
- 上游 `isError`、空响应或无法解析且无文本的结果会直接抛错，不会把工具错误当作业务数据。
- 地址格式、参数名或编码无效时抛出带 `OBJECT_INVALID_REF` 的错误。
- 上游业务记录不存在时仍由上游错误或空结果表达，适配器不伪造成功对象。

## 未实测说明

本适配器依据任务提供的最小契约、上游 README 摘录和服务器元数据编写，未连接在线服务实测。`check_payment_support` 与 `find_merchants` 的完整输入输出 Schema 未在材料中给出，参数名按 README 中反复出现的 `merchant`、`asset`、`network`、`product`、`country` 映射；若上游实际字段名或必填条件不同，调用会返回上游错误而不会静默伪造数据。示例中的 `porkbun.com`、`USDC`、`BTC` 均来自上游 README 的公开示例，但示例调用是否成功仍取决于服务当前状态。
