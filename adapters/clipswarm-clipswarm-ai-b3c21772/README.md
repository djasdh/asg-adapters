# ClipSwarm 任务列表适配器

## 上游与地址

- 上游：ClipSwarm 官方 MCP，注册名 `ai.clipswarm/mcp`，仓库 `marginsystems/clipswarm-mcp`，修订 `f50f41f91b04c701458d2da3258683e2222af6ba`。
- 发布包：npm `clipswarm-mcp@0.2.3`，通过 stdio 启动。
- 远端地址：`https://clipswarm.ai/v1/mcp`，支持 Streamable HTTP 与 OAuth 2.1 + PKCE。
- 适配器 ID：`clipswarm-clipswarm-ai-b3c21772`。
- 可解析地址：`clipswarm-clipswarm-ai-b3c21772@jobs`。

## 部署与凭据

`gateway.yaml` 使用本地 stdio 桥接：`npx -y clipswarm-mcp@0.2.3`，要求 Node.js 20 及以上。必须通过环境变量 `CLIPSWARM_API_KEY` 提供 ClipSwarm API Key，值形如 `sck_...`，可在 `https://clipswarm.ai/dashboard` 的 Integrations 页面创建。网关配置中只写了 `env:CLIPSWARM_API_KEY` 占位，不包含实际凭据。上游还支持可选的 `CLIPSWARM_URL`；本适配器未设置它，因此使用默认地址。远端 OAuth 方式无需 API Key，但需要交互式授权，当前网关片段未配置该方式。

`list_jobs` 读取账号私有数据，调用时需要有效凭据；未提供凭据或凭据失效时，适配器返回 `OBJECT_AUTH_REQUIRED`。本适配器没有无凭据即可读取的公开示例。

## 对象与能力

仅提供一个对象 `jobs`，地址为 `clipswarm-clipswarm-ai-b3c21772@jobs`。解析该地址会调用上游只读工具 `list_jobs`，参数为 `{}`，并把上游返回的任务列表数据原样放在 `data` 中。没有提供搜索能力、分页链接或任务详情引用。

未实现 `post`、`short-video`、`video` 对象，也未实现单个 `job` 的独立引用。原因如下：给定节选只明确列出了 `list_jobs`、`get_job` 等工具名称，没有给出发布、视频或短视频的读取工具及参数结构；`get_job` 的参数名与响应 Schema 也没有出现在材料中。由于无法确认任务 ID 的真实格式，并且不能伪造 ID 或生成无法解析的引用，适配器没有声明 `job=<id>` 地址。`jobs` 内的数据可以包含真实任务记录，但本适配器不把其中未经证实的字段转换为对象引用。

## 只读与未实测说明

适配器仅绑定 `list_jobs`，不调用 `create_job`、`wait_job`、编辑器、记忆写入或任何其他写操作。上游调用只使用 `ctx.mcp.call`。

当前环境没有 ClipSwarm 账号 API Key，因此未实际调用 `list_jobs`，也未验证其真实响应结构、错误文本或凭据要求是否与公开文档完全一致。代码按 MCP 常见结果形式读取 `structuredContent`，否则解析首个文本内容块中的 JSON；若上游实际返回格式不同，适配器会返回 `OBJECT_INVALID_RESPONSE`，不会把错误文本或空内容当作业务数据。
