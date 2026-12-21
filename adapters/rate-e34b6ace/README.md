# rate-e34b6ace

Rate-API 的单源 ASG 适配器，适配器身份为 `rate-e34b6ace`，上游平台为 Rate-API。

## 上游与启动方式

- 上游仓库：<https://github.com/Vilgar/rate-api-mcp>
- 上游 npm 包：`@rate-api/mcp`，固定版本 `1.1.2`
- 上游文档：<https://rate-api.com/docs/api>
- 上游 MCP 远端地址：`https://rate-api.com/mcp/oauth`、`https://rate-api.com/mcp`
- 本适配器通过 stdio 启动：`npx -y @rate-api/mcp@1.1.2`

`gateway.yaml` 为每个上游工具单独绑定一个实例，均为只读查询，不调用创建或删除提醒等写操作。

## 地址与对象

地址格式为 `rate-e34b6ace@<对象>=<标识>`，支持以下对象：

| 对象 | 示例 | 上游工具 |
| --- | --- | --- |
| `api-status` | `rate-e34b6ace@api-status=current` | `get_api_status` |
| `exchange-rate` | `rate-e34b6ace@exchange-rate=USD/EUR` | `get_pair_rate` |
| `latest-rates` | `rate-e34b6ace@latest-rates=USD?symbols=EUR,GBP` | `get_latest_rates` |
| `historical-rates` | `rate-e34b6ace@historical-rates=2024-01-15` | `get_historical_rates` |
| `currency-conversion` | `rate-e34b6ace@currency-conversion=USD/EUR/100` | `convert_currency` |

`exchange-rate` 只查询单个货币对；`latest-rates` 返回基准货币的汇率表，可选 `symbols` 过滤。`historical-rates` 默认以 USD 为基准，周末和节假日由上游返回最近一个较早工作日的汇率。

## 凭据与套餐要求

- `api-status` 对应 `get_api_status`，无需 API Key，是无凭据即可尝试读取的公开动态数据示例。
- `exchange-rate` 和 `latest-rates` 需要 `RATE_API_KEY`，免费套餐可用。
- `historical-rates` 和 `currency-conversion` 需要 `RATE_API_KEY` 且需要 Pro 或更高套餐。
- `gateway.yaml` 中仅使用 `env:RATE_API_KEY` 占位，不包含实际凭据；部署时由运行环境提供该变量。
- 上游缺少 Key、Key 无效或套餐不支持时，适配器按上游错误信息归类为 `OBJECT_AUTH_REQUIRED`；无效货币对等错误归类为 `OBJECT_NOT_FOUND`。

## 部署与未实测说明

将 `gateway.yaml` 片段合入网关配置，并设置环境变量 `RATE_API_KEY` 后，即可通过网关解析上述引用。`get_api_status` 的实例未注入 Key，其他实例注入了 `RATE_API_KEY`。

本适配器未使用真实 API Key 联网实测，也未验证远端 `/mcp/oauth` 的 OAuth 流程；工具名称、参数和响应处理基于所给仓库材料。材料未提供 `get_crypto_rates`、行情类工具及 `tv-show` 的完整输入 Schema，因此未实现这些对象，也未实现搜索能力。错误分类依赖上游错误文本匹配，实际错误措辞可能不同。
