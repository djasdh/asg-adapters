# REKTLABS Token Risk ASG 适配器

适配器 ID：`rektlabs-token-risk-94fc2dd3`。平台为 **REKTLABS Token Risk**（`fun.rektlabs/api`、`REKTLABS Token Risk`），适配器本身只负责把上游 MCP 工具映射为 ASG 对象与搜索能力。

## 上游与地址

- MCP 地址：`https://api.rektlabs.fun/mcp`（streamable HTTP）
- API 站点：`https://api.rektlabs.fun`
- 仓库：`https://github.com/ariaerendev/x402-api`
- 证据版本：`7d79e93c6f3a19d9d83a9a36e7a0be1c2f5270d6`
- 上游工具：`rekt_score`、`trending_boosted`、`new_profiles`、`rekt_search`。工具名按仓库 Worker 中 `/v1/` 路径去前缀、非字母数字转下划线的规则绑定。
- 上游文档列出的价格为：风险评分 `$0.005`、boosted/trending `$0.003`、新代币资料 `$0.003`、代币搜索 `$0.005`。

## 对象与引用

| 对象 | 引用 | 说明 |
| --- | --- | --- |
| `score` | `rektlabs-token-risk-94fc2dd3@score=base:0x4200000000000000000000000000000000000006` | 读取单个代币的风险评分/信号；`<chain>:<address>` 必须是真实链与代币地址。 |
| `trending` | `rektlabs-token-risk-94fc2dd3@trending=latest` | 读取当前 boosted/trending 代币列表。 |
| `new_profiles` | `rektlabs-token-risk-94fc2dd3@new_profiles=latest` | 读取新创建的代币资料列表。 |

每次 `resolve` 都直接调用对应上游工具，不依赖先前的搜索、工具列表或会话。上游返回数组时，适配器包装为 `{ "items": [...] }`；返回对象时保留原结构。

## 搜索

搜索 ID：`gateway.search:rektlabs-token-risk-94fc2dd3`。

搜索调用 `rekt_search`，接收代币符号、名称或地址类查询词，并从可识别的结果行中提取 `chainId` 与代币地址，生成可再次读取的 `score` 引用。结果文本包含名称/符号、链、地址及可用的价格、流动性、FDV。`recallLimit` 会被限制在 1 到 20 之间，默认 5。

## 部署

将以下三个文件放入 ASG 扩展/网关配置：

- `asg-extension.json`：声明扩展、对象与搜索能力。
- `index.mjs`：实现 `resolve`、`engine` 与上游 MCP 调用。
- `gateway.yaml`：声明四个上游 MCP 工具绑定和扩展的 `mcp_sources`。

`gateway.yaml` 中的 MCP 源均已设置 `adapter_only: true`，只通过 `ctx.mcp.call` 访问上游。

## 凭据、支付与前置条件

- 上游声明 **无需账号、无需 API key**，但它是 x402 按次付费 API：计价资产为 Base 主网 USDC，协议为 x402 v2 exact scheme。
- 因此实际读取需要网关的 MCP 客户端具备 x402 支付能力，并已配置可用的支付钱包/ facilitator。本适配器不保存私钥，也不包含实际凭据。
- 未配置支付时，上游会返回 HTTP 402 / 支付挑战；对象读取会抛出 `OBJECT_PAYMENT_REQUIRED`，搜索会返回失败结果。
- 上游说明失败的调用（HTTP 400+）不会被结算。所有绑定工具都是只读查询，不调用写操作。
- 仓库中的免费路径（如 `/health`、`/llms.txt`）不是可独立寻址的业务对象，也未绑定为 MCP 工具。

## 未实测情况

本次交付未对任何付费端点进行真实调用，也未验证 x402 支付结算。节选材料未包含完整的 OpenAPI 与 `tools/list` 输入 Schema，因此：

- 工具名来自仓库 Worker 的路由命名规则；`score` 的调用会把 `chain:address`、地址、链及查询兼容字段一并传给 `rekt_score`，搜索会同时传入 `query` 与 `q`。
- 响应解析兼容常见 DexScreener 风格字段及多种数组包裹形式；若真实响应结构不同，搜索会返回无法识别结构的错误，对象会保留上游原数据。
- 上线前应在已配置 x402 支付的网关环境中，用上表中的真实引用分别实测 `rekt_score`、`trending_boosted`、`new_profiles` 与 `rekt_search`，确认实际输入参数名与响应字段。
