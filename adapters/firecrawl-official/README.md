# firecrawl-official

ASG 单源适配器，封装 Firecrawl 官方 MCP 的公开网页读取与网页搜索能力。只对外暴露两个业务原子能力，不把上游工具逐个照搬为业务能力。

## 业务能力与输入输出

### 1. web-page：按 URL 读取网页

- 地址格式：`firecrawl-official@web-page=<url>`
- 示例：`firecrawl-official@web-page=https://example.com`
- 业务输入：一个 http(s) URL，由 `resolve` 直接从地址中解析；调用者无需先获取内部 ID。
- 输出：`web-page` 对象，`data` 包含：
  - `url`：最终读取的 http(s) URL；
  - `title`：页面标题，上游提供时返回；
  - `markdown`：页面正文 Markdown；
  - `metadata`：上游返回的页面元数据，存在时保留。
- 错误处理：地址不是 `web-page=<url>` 或不是合法 http(s) URL 时抛 `OBJECT_INVALID_REF`；上游返回未授权/凭据错误时抛 `OBJECT_AUTH_REQUIRED`；404 类错误抛 `OBJECT_NOT_FOUND`；其余上游错误抛 `UPSTREAM_ERROR`。上游未返回页面正文时按失败处理，不返回空壳对象。
- 不预取其他页面，不生成不可解析的关联引用。

### 2. 搜索：`gateway.search:firecrawl-official`

- 业务输入：`query`（必填搜索词）和 `options.recallLimit`（希望召回的数量，按上游 `limit` 传递，限制在 1–100，缺省为 5）。
- 成功输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - 每个候选的 `ref` 是可直接冷启动读取的 `firecrawl-official@web-page=<url>`；
  - `text` 是单行候选说明，包含实际标题、摘要和 URL，避免换行拆成多个候选。
- 失败输出：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 搜索只返回候选，不读取候选页面；后续读取由 Agent 按需调用 `web-page` 或自行处理。

## 上游工具与必要转换

| 业务能力 | 网关源键 | 上游工具 | 调用参数 | 转换说明 |
| --- | --- | --- | --- | --- |
| 读取网页 | `firecrawl_official_scrape` | `firecrawl_scrape` | `{ url }` | 从 `structuredContent` 或文本 JSON 中解包 `data`；正文取 `markdown`/`html`/`rawHtml`/`text`；标题取 `title` 或 `metadata.title`；最终 URL 取 `metadata.sourceURL`/`metadata.url`/`data.url`，缺省回退到请求 URL；保留非空 `metadata`。 |
| 搜索网页 | `firecrawl_official_search` | `firecrawl_search` | `{ query, limit }` | 从 `data.web`、`data.results`、`data.items`、顶层同名字段或直接数组提取候选；只接受 http(s) URL；为每条候选生成 `firecrawl-official@web-page=<url>`；将标题、摘要、URL 合并为单行文本并截断到 800 字符以内。 |

上游工具通过 `ctx.mcp.call` 只读调用，不调用写入、任务创建或导出类工具。

## 部署与网关配置

- `asg-extension.json` 声明对象 `web-page` 和搜索引擎 `firecrawl-official`，提供的搜索能力 ID 为 `gateway.search:firecrawl-official`，与 `index.mjs` 导出的 `engine.id` 一致。
- `gateway.yaml` 在 `search.sources` 下为两个原生工具分别注册独立实例，并在 `extensions.firecrawl-official.mcp_sources` 中同时引用这两个源键。
- 两个源均绑定到题目给出的远端 MCP 地址 `https://mcp.firecrawl.dev/v2/mcp`，使用 HTTP 传输。
- 部署时通过环境变量提供 `FIRECRAWL_API_KEY`；`gateway.yaml` 中仅使用占位符 `Authorization: "env:FIRECRAWL_API_KEY"`，不包含实际凭据。
- 如果改用自建或兼容的 Firecrawl API 地址，需要相应修改 `gateway.yaml` 中的 URL 和凭据环境变量，`index.mjs` 无需改动。

## 凭据要求与限制

- 当前配置使用 Firecrawl 远端托管 MCP 端点，需要有效的 Firecrawl API 凭据（`FIRECRAWL_API_KEY`）才能调用搜索和抓取。
- 上游仓库代码中的无凭据 keyless 模式只适用于本地 stdio 启动且同时未设置 `FIRECRAWL_API_KEY` 与 `FIRECRAWL_API_URL` 的场景；本适配器的网关配置采用远端 HTTP，不假设 keyless 可用，也不宣称存在未登录即可成功的远端示例。
- 若后续改为本地 stdio 绑定，需使用上游真实 npm 包及固定版本后再调整 `gateway.yaml`；本次材料未提供可直接引用的固定包版本，因此未做该配置。

## 未实测情况

- 未使用真实凭据连接 `https://mcp.firecrawl.dev/v2/mcp`，未执行在线搜索或在线抓取验证。
- 响应解析依据任务提供的上游代码与 Firecrawl v2 常见响应字段（如 `data.web`、`data.markdown`、`metadata`）做了兼容处理；若上游实际响应结构发生变化，可能需要调整解析逻辑。
- 远端端点的实际限流、计费、地域可用性、认证失败错误文本及超时行为均未实测。
- 本地无凭据 keyless 模式未在本次部署中启用，也未实测。
