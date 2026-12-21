# XRPLME 数据接口适配器

## 上游

- 名称：XRPLME - Paid Data APIs for AI Agents
- 仓库：https://github.com/DaimyoVegan/xrplme-mcp-server
- 托管 MCP 地址：https://api.xrplme.online/mcp
- 传输方式：Streamable HTTP
- 上游版本：1.5.1
- 适配器修订依据：9650cdaa10117470de34488468f877c8ed783adc

本适配器仅访问只读查询工具，不调用发布意向、提交调查、购买 Pro 等写操作。没有实现搜索入口，因为材料中没有可免费按关键词搜索并返回结构化结果的公开工具。

## 对象

| 对象类型 | 地址示例 | 上游工具 | 凭据条件 |
| --- | --- | --- | --- |
| `country` | `xrplme-paid-data-apis-for-ai-agents-f1fd81eb@country=thailand` | `xrplme_get_country_status` | 免费，无需账号或 API Key |
| `country_list` | `xrplme-paid-data-apis-for-ai-agents-f1fd81eb@country_list=all` | `xrplme_list_countries` | 免费 |
| `pricing` | `xrplme-paid-data-apis-for-ai-agents-f1fd81eb@pricing=all` | `xrplme_get_pricing` | 免费 |
| `weather` | `xrplme-paid-data-apis-for-ai-agents-f1fd81eb@weather=thailand` | `xrplme_weather` | 上游按次收费，需 x402 支付 |
| `company` | `xrplme-paid-data-apis-for-ai-agents-f1fd81eb@company=OpenAI` | `xrplme_entity_lookup` | 上游按次收费，需 x402 支付 |

`country` 返回的是上游的实时状态探测结果，不是完整的国家政策数据。`country_list` 是集合对象，其 `data.items` 是由上游列表中的 slug 生成的可解析 `country` 引用，不会为缺少合法 slug 的行生成引用。

`weather` 和 `pricing` 的作用域查询会附带指向同 slug 的 `country` 关联。其他对象没有添加材料无法证明的业务关联。

## 凭据与付费条件

上游没有账号和 API Key，免费工具可直接调用。`xrplme_weather` 和 `xrplme_entity_lookup` 属于付费工具，按次通过 x402 结算；材料列出的支付参数包括 XRP Ledger 的 `x_payment_signature` 与 `x_inv_id`、Solana 的 `x_sol_payload` 或 `x_sol_tx`、Base 的 `x_base_tx`。

本适配器不代付、不生成支付签名，也不在配置中保存任何实际凭据。网关未提供支付能力时，付费工具通常返回支付要求或错误，适配器会将其转换为 `OBJECT_AUTH_REQUIRED`。这不是把错误当成业务数据。免费对象不依赖此条件。

## 部署

将 `gateway.yaml` 中的五个 `search.sources` 绑定和一个 `extensions` 条目合并到网关配置。每个上游工具单独绑定一个实例，全部使用固定远端地址与 `adapter_only: true`，超时 30 秒。无需额外 headers；若部署平台需要透传支付相关能力，应由平台侧另行实现，不能把实际签名写入本文件。适配器入口为 `index.mjs`，由 ASG 注入 `ctx.mcp.call`。

## 未实测说明

- 本次交付未连接上游、未执行任何实时调用，也没有可用或使用任何支付凭据。
- 免费工具的实时可用性、国家 slug 的完整集合和价格响应均未在本环境验证。
- 材料只给出了工具名称、参数和计费说明，没有给出各工具的完整响应 Schema。实现优先读取 MCP 的 `structuredContent`，否则尝试解析文本内容中的 JSON；若只有纯文本则包装为 `{text}`。
- `country_list` 的解析兼容顶层数组以及 `countries`、`items`、`results`、`data` 等数组字段，并只接受看起来符合 slug 格式的项；如果上游实际列表结构不同，会返回 `OBJECT_UPSTREAM_ERROR` 而不是伪造引用。
- 付费工具未实测支付流程；当前实现只负责在未支付或支付失败时准确报错。
