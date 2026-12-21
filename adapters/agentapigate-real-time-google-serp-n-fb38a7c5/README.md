# AgentAPIGate 实时 Google 搜索适配器

本适配器把 AgentAPIGate MCP 中已能确认的 `search.google.web` 与 `get_endpoint_schema` 能力映射为可寻址对象和搜索入口，全程只读。

## 上游与地址

- 上游名称：AgentAPIGate — Real-Time Google SERP, News & Web Search API（`ai.agentapigate/serp-api`）
- 上游 MCP 地址：`https://mcp.agentapigate.ai/mcp`，传输方式为 Streamable HTTP
- 上游仓库：`agentapigate-dev/agentapigate-mcp`，固定修订 `8f03060019618fc77a234eacfd8df99c78ac795c`
- 上游公开工具：`search_endpoints`、`get_endpoint_schema`、`call_endpoint`、`get_account_status`。本适配器只绑定并调用其中的 `get_endpoint_schema` 和 `call_endpoint`，不调用任何写操作。

## 提供的对象与搜索

### search-result

通过 `call_endpoint` 调用 `search.google.web`，参数为 `{"q":"查询词","limit":数量}`，返回格式固定请求为 `json`。单条结果被映射为 `search-result` 对象。

地址格式为 `适配器 ID@search-result=<查询词 base64url>.<从 1 开始的结果序号>`。示例：

`agentapigate-real-time-google-serp-n-fb38a7c5@search-result=TUNQIHNlcnZlcnM.1`

其中 `TUNQIHNlcnZlcnM` 解码为 `MCP servers`。读取该地址会重新执行同一查询并取对应序号，不依赖先前的搜索会话。结果序号最多支持 50。

### api

通过 `get_endpoint_schema` 按端点 ID 读取目录条目的输入 Schema、示例参数和价格信息。示例：

`agentapigate-real-time-google-serp-n-fb38a7c5@api=search.google.web`

`agentapigate-real-time-google-serp-n-fb38a7c5@api=youtube.video.transcript`

### 搜索入口

搜索器 ID 为 `gateway.search:agentapigate-real-time-google-serp-n-fb38a7c5`，使用 `search.google.web` 实时检索。每条候选包含完整 `search-result` 地址和单行标题、摘要、链接文本。

## 凭据要求

- `call_endpoint` 需要上游认证。网关配置通过 `Authorization: env:AGENTAPIGATE_API_KEY` 注入，部署环境需设置 `AGENTAPIGATE_API_KEY`，值应为在 AgentAPIGate 领取的 API Key；仓库和本文件不包含任何实际凭据。
- 上游桌面/直接连接说明还提供 OAuth 2.1 作为替代认证方式；本网关配置使用静态 API Key，不实现 OAuth 流程。
- `get_endpoint_schema` 按上游文档属于无需密钥即可读取的发现工具，因此 `gateway.yaml` 中该实例未配置认证头。如果上游后续改为统一鉴权，该对象也需要 API Key。
- `call_endpoint` 每次调用可能按上游价格计费。实现未传递 `max_cost_usd`，调用方应自行控制查询次数。

## 部署方式

1. 将 `index.mjs`、`asg-extension.json` 和 `gateway.yaml` 片段放到 ASG 0.6.2 网关配置中。
2. 在网关进程中设置 `AGENTAPIGATE_API_KEY`。
3. `gateway.yaml` 将 `apg_get_endpoint_schema` 和 `apg_call_endpoint` 分别绑定到同名原生工具，并挂到扩展 `agentapigate-real-time-google-serp-n-fb38a7c5` 的 `mcp_sources`。
4. 无需本地安装依赖；适配器只通过 `ctx.mcp.call` 访问上游。

## 未实测情况与限制

- 编写时没有可用的 `AGENTAPIGATE_API_KEY`，未调用真实上游，也未验证账户余额、限流、价格和响应延迟。
- 材料仅明确给出端点 ID `search.google.web`、`web.extract.markdown`、`youtube.video.transcript`，以及 `search.google.web` 的参数示例 `{"q":"MCP servers","limit":5}`。本适配器只实现 `search.google.web` 和端点 Schema 查询，没有猜测 News、社交、电商、金融等其他端点的参数或响应格式。
- 材料没有给出 `search.google.web` 在 `format:"json"` 下的确切 JSON 字段名。实现会从 `results`、`items`、`organic_results`、`web_results`、`data`、`result` 等常见容器中递归寻找结果数组，并从 `url/link/href`、`title/name/headline`、`snippet/description/content` 等常见字段中归一化标题、链接和摘要。若实际响应结构不在这些范围内，搜索会返回失败或对象读取会报不存在。
- `get_endpoint_schema` 的响应也未实测；实现保留其 JSON 对象，若上游只返回非 JSON 文本则保留为包含 `text` 字段的对象。
- `search-result` 是按“查询词 + 序号”重新查询得到的位置引用，不是 Google 或 AgentAPIGate 的永久结果 ID。上游排名变化后，同一地址可能指向不同内容；目标位置不存在或缺少 URL 时返回 `OBJECT_NOT_FOUND`。
- 未找到结果数组、上游报错、认证缺失或查询词非法时，搜索器返回 `{ok:false, latencyMs, error:{kind:"api", message}}`，不把工具错误包装成对象数据。
