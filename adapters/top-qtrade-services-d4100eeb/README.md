# QTrade 加密分析与接口目录适配器

适配器 ID：`top-qtrade-services-d4100eeb`

上游：QTrade 公开 MCP 服务 `https://api.qtrade.top/mcp`。该 MCP 只提供免费、只读的服务目录、请求 Schema、示例输入与参考价格，不负责签名、支付或执行付费分析。

## 业务对象

| 对象 | 地址格式 | 示例 | 输入 | 输出 |
|---|---|---|---|---|
| `api` | `top-qtrade-services-d4100eeb@api=<service-id>` | `top-qtrade-services-d4100eeb@api=perp-carry` | 上游服务 ID，例如 `perp-carry`、`preflight` | 该服务的公开说明对象；保留上游详情中的字段并确保包含 `id`。`links.schema` 指向同一服务的请求 Schema。 |
| `crypto` | `top-qtrade-services-d4100eeb@crypto=<service-id>` | `top-qtrade-services-d4100eeb@crypto=market-funding-stress` | 上游服务 ID | 从服务说明中提取的加密分析业务概要，包括名称、描述、标签、价格、状态、入口等实际返回字段。`links.api` 与 `links.schema` 指向完整说明和请求 Schema。 |
| `schema` | `top-qtrade-services-d4100eeb@schema=<service-id>` | `top-qtrade-services-d4100eeb@schema=defi-protocol-health` | 上游服务 ID | 请求结构与示例输入的规范化视图，包含 `id` 以及上游详情中存在的 Schema、字段、必填项、示例等字段；若上游未使用这些字段名，则通过 `document` 保留完整详情。`links.api` 指向完整说明。 |

说明：

- `api` 是接口说明文档，不是分析结果。
- `crypto` 只表示“加密分析服务条目”的元数据投影，不包含实时行情、风险分数、报价或任何付费分析结果。
- `schema` 只是同一服务详情中的请求规格视图，不额外调用其他上游工具。
- 所有对象都通过服务 ID 冷启动读取，不依赖搜索结果、会话、工具列表或先前调用。
- 关联链接只生成地址，不在读取对象时预取。

## 搜索能力

搜索入口：`gateway.search:top-qtrade-services-d4100eeb`

- 输入：`query` 为自然语言或关键词，例如 `BTC funding rate`、`DeFi protocol health`、`preflight risk`；`options.recallLimit` 控制返回候选数，默认 10，范围为 1 至 50。
- 行为：调用上游 `list_services`，将返回目录规范化为服务记录数组，按 `id`、`name`、`description`、`category`、`domain`、`agentId`、`tags` 做本地关键词匹配与排序。
- 输出：`{ ok, latencyMs, results }`。每条结果包含单行 `text` 与可解析引用 `top-qtrade-services-d4100eeb@api=<service-id>`。
- 失败：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`，不把错误包装成候选。
- 搜索只返回候选，不自动打开首项；调用者必须明确选择某个引用后再读取。

## 上游工具与中间转换

仅使用以下两个只读上游工具：

| 网关源名 | 上游工具 | 参数 | 用途与转换 |
|---|---|---|---|
| `qtrade_list_services` | `list_services` | `{}` | 读取服务目录。适配器兼容 `structuredContent` 或文本 JSON，并从 `services`、`items`、`results`、`tools`、`result`、`data` 或对象映射中提取服务记录，再用于搜索和生成候选引用。 |
| `qtrade_describe_service` | `describe_service` | `{ id: "<service-id>" }` | 读取指定服务详情。适配器从 `structuredContent` 或文本 JSON 解析，并解包 `service`、`result`、`data`、`item` 外层；校验返回的 `id` 未指向其他服务，再分别投影为 `api`、`crypto`、`schema` 对象。 |

未调用上游付费 REST 接口，未发送 `PAYMENT-SIGNATURE`，未进行钱包登录、签名或支付。上游文档中提到的付费分析、报价、链上核验等能力不在本适配器职责内。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展部署目录。
2. 网关需允许远程 Streamable HTTP MCP 传输，并能访问 `https://api.qtrade.top/mcp`。
3. `gateway.yaml` 中两个源分别绑定原生工具 `list_services` 与 `describe_service`，且都列入 `top-qtrade-services-d4100eeb.mcp_sources`。
4. 扩展键、manifest `id` 与搜索运行时名均严格使用 `top-qtrade-services-d4100eeb`；搜索 `id` 为 `gateway.search:top-qtrade-services-d4100eeb`。
5. `index.mjs` 为无第三方依赖的 ESM，可直接由支持 ASG 0.6.2 的运行时加载。

## 凭据要求

- 上游 MCP 为公开只读服务，不需要 API Key、Cookie、钱包或 x402 支付签名。
- `gateway.yaml` 未配置认证头，也未写入任何凭据。
- 若未来上游改为需要认证，应通过 `env:` 占位注入到网关源配置，不要在代码或清单中写入密钥。
- 本适配器不处理付费接口，因此不要求也不接受任何支付私钥或签名材料。

## 未实测与边界

- 本次编写未实际连接 `https://api.qtrade.top/mcp`，未执行 `tools/call` 或付费请求。`list_services` 与 `describe_service` 的工具名、参数和用途来自随附上游文档；具体响应字段以实时上游为准。
- 已按文档实现 `structuredContent` 与文本 JSON 两种 MCP 返回方式，并对常见外层包装和服务数组字段做兼容解析；若实时响应使用未覆盖的字段结构，搜索会明确失败，而不会伪造候选或对象。
- `api`、`crypto`、`schema` 三类对象均依赖 `describe_service` 可返回对应服务详情；若上游对某 ID 返回错误，读取会失败并尽量标记 `OBJECT_NOT_FOUND`。
- `crypto` 与 `schema` 是同一详情文档的不同业务投影，不是独立的实时数据源。未声明任何未查证的行情、交易、支付或链上查询能力。
- 清单中的示例 ID 均来自上游公开文档与目录快照；`market-funding-stress` 在快照中处于审核中状态，但仍作为公开服务目录条目存在，实际可用性以实时上游为准。
