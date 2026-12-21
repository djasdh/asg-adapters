# webtruth-agent-1534b5d6

## 概述

本扩展包只对外暴露两个业务对象和一个目录搜索能力：

- 搜索：`gateway.search:webtruth`，从 WebTruth Agent API 的免费服务目录返回 API 候选。
- `api` 对象：WebTruth 服务目录中的一个 API 条目。
- `citation` 对象：针对单个页面地址和声明或引文的核验结果。

上游为 WebTruth Agent API，MCP 入口为 `https://webtruth.carisdevil.workers.dev/mcp`，传输类型为 Streamable HTTP。所有上游访问均通过 `ctx.mcp.call` 完成，不写入上游。

## 业务输入与输出

### 搜索

- 引擎标识：`engine.group = gateway.search`，`engine.name = webtruth`，`engine.id = gateway.search:webtruth`。
- 输入：`query` 必填；`options.recallLimit` 控制返回候选数，默认 10，范围 1 到 50；`options.signal` 用于取消。
- 上游调用：`get_service_catalog`，无参数，免费、无需登录或支付。
- 输出：成功时返回 `{ ok: true, latencyMs, results }`，每个候选为 `{ ref, text }`；`text` 是单行摘要，包含 API 名称、描述、端点、价格等目录中实际存在的字段。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把工具错误伪装成候选。
- 能力示例查询：`verify citations`、`domain intel`、`academic DOI`、`agent readiness`。

### `api` 对象

- 地址格式：`webtruth-agent-1534b5d6@api=<tool_name>`，其中 `<tool_name>` 是服务目录中 API 条目的名称。
- 示例地址：
  - `webtruth-agent-1534b5d6@api=inspect_domain_intel`
  - `webtruth-agent-1534b5d6@api=audit_agent_readiness`
  - `webtruth-agent-1534b5d6@api=verify_citations`
  - `webtruth-agent-1534b5d6@api=verify_academic`
- 读取方式：解析并 URL 解码名称后，实时调用 `get_service_catalog`，按目录条目的名称精确匹配，返回该条目本身。不依赖之前是否搜索过，也不缓存内部 ID。
- 输出 `data` 为上游目录中的原始条目对象，保留其价格、输入 Schema、示例等字段。
- 这些示例读取的是目录条目，不执行对应收费工具，因此在无凭据、无支付的情况下可由 `get_service_catalog` 免费读取。
- 找不到精确名称时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`。

### `citation` 对象

- 地址格式：`webtruth-agent-1534b5d6@citation=<URL编码的页面地址>|<URL编码的声明或引文>`。
- 示例地址：`webtruth-agent-1534b5d6@citation=https%3A%2F%2Fexample.com%2F|Example%20Domain`
- 读取方式：解析地址，校验 URL 为 http/https 且声明非空；调用 `verify_citations`，请求体为 `{"items":[{"url":"...","claim_or_quote":"..."}]}`，每次只提交一个待核验项；随后从响应中提取该单项的核验结果作为 `data`。
- 不自动拼接多个页面或多个声明；需要批量核验时由 Agent 在 Python 中逐项调用。
- 这是收费能力：上游 README 标明 `verify_citations` 价格为每次 `$0.02` USDC（Base 网络），采用 x402 按次付费，不是账号登录。没有 x402 支付能力的普通网关 MCP 客户端会收到支付要求，适配器会抛出带 `OBJECT_PAYMENT_REQUIRED` 的错误。
- 若未配置可完成 x402 支付竞态的传输层或代理，`citation` 示例地址虽然格式有效，但不会成功返回核验结果；免费可读的示例对象是上面的 `api` 条目。

## 上游工具与中间转换

| 上游工具 | 适配器用途 | 是否直接暴露为独立工具 |
|---|---|---|
| `get_service_catalog` | 搜索候选；解析 `api` 对象 | 否 |
| `verify_citations` | 解析 `citation` 对象 | 否 |

未绑定 `inspect_domain_intel`、`audit_agent_readiness`、`verify_academic`；它们仅作为目录中的 `api` 条目数据出现，不会被本适配器调用。

中间转换均限定在完成同一项读取所需范围内：

- MCP 结果优先读取 `structuredContent`；否则读取 `content` 中的文本并解析为 JSON；空响应或非 JSON 响应会报错。
- 服务目录提取兼容 `tools`、`services`、`items`、`catalog`、`apis`、`endpoints`、`data` 等常见容器数组，进入最多两层；条目名称兼容 `name`、`tool`、`tool_name`、`id`、`slug`、`endpoint`、`path`。
- `citation` 地址仅做 URL 解码、http/https 校验和参数组装；引用核验响应按 `results`、`items`、`verifications`、`citations`、`result`、`data` 或顶层单项结果提取；若明显为失败载荷则报错，不把它作为对象返回。

## 部署与凭据要求

- 将本目录的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到 ASG 网关；`manifest.id` 和 `gateway.yaml` 的 `extensions` 键均为 `webtruth-agent-1534b5d6`。
- `gateway.yaml` 中两个 MCP 源均直接连接公开的远程 Streamable HTTP 地址。
- 无需为免费目录配置任何登录凭据、API Key 或静态 Authorization 请求头；本包不包含任何实际凭据。
- 使用 `citation` 对象需要上游要求的 x402 按次支付能力（Base 网络 USDC 钱包及可处理 HTTP 402 / `PAYMENT-SIGNATURE` 的传输层或代理）。当前网关片段没有内置支付签名配置，因此只声明条件，不伪造可复用支付密钥。
- 上游也支持沙箱模式，但那是上游部署侧的配置；本包连接的是公开生产入口，不假设其处于沙箱或免费状态。

## 未实测情况

- 本包在离线环境中按任务提供的 README、server.json 和 worker.js 节选编写，未实际向公网发送 MCP 请求。
- `get_service_catalog` 的完整响应字段结构未在节选中出现（worker.js 节选被截断），因此目录解析采用上述兼容提取；若实际响应结构不在兼容范围内，适配器会明确报错，不会编造条目。
- `citation` 示例的有效性依赖 x402 支付，未使用任何钱包或支付凭据实测；也未验证实际 `verify_citations` 响应的完整字段布局，仅按公开文档的单项请求和常见结果容器提取。
- 免费 `api` 读取和搜索不依赖 `verify_citations` 的支付条件；`citation` 读取在无 x402 支付能力时应返回支付要求错误。
