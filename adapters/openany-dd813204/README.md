# OpenAny 目录适配器（openany-dd813204）

## 上游与地址

- 上游：OpenAny（B2A Gateway），仓库 `siopenany/openany-mcp`，接口依据的提交为 `f958815bcd3e3fcc989ec48b02f09fb5553d16ec`。
- 服务地址：`https://mcp.openany.si/`，传输方式为 Streamable HTTP；网关配置中使用 `type: http`。
- 本适配器只读，只通过 `ctx.mcp.call` 调用三个公开目录工具：`search_apis`、`get_api`、`openany_overview`。不调用 `run_api`、`get_account` 或任何写操作。

## 适配内容

- 搜索入口：`gateway.search:openany-dd813204`，调用 `search_apis`，将 API 与模型目录结果转成单行文本，并为每条结果生成可解析的对象引用。
- `api` 对象：表示 OpenAny 目录中的数据 API 条目，引用格式为 `openany-dd813204@api=<id>`。
- `model` 对象：表示目录中的 AI 模型条目，引用格式为 `openany-dd813204@model=<id>`。
- `overview` 对象：通过 `openany_overview` 读取实时目录统计，引用格式为 `openany-dd813204@overview=current`，无需参数，可作为无凭据的公开动态数据示例。
- 已知 `api`、`model` 引用会直接调用 `get_api` 冷启动读取，不依赖之前的搜索、会话或工具列表。

## 凭据要求

- 目录搜索、目录条目读取和目录概览均属于公开发现能力，不需要 OpenAny API key；因此网关配置没有设置 `Authorization` 请求头，也不包含任何实际凭据。
- 上游文档说明 `run_api` 和需要登录的账户读取才需要 `Authorization: Bearer <OPENANY_API_KEY>`，并可能按次计费。本适配器未实现这些能力，也没有假设部署环境中存在该密钥。
- 加密行情等数据 API 的目录信息可通过 `api` 对象和搜索入口发现，例如 CoinGecko、DefiLlama；真正取价属于付费执行，未纳入本适配器。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录，或按网关现有流程加载该扩展。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并进网关配置；三个 MCP 源分别绑定 `search_apis`、`get_api`、`openany_overview`。
3. 网关需要能够访问 `https://mcp.openany.si/`。本适配器不需要额外 npm 依赖，也不需要环境变量。
4. 配置后可通过搜索入口查询目录，或直接解析 `openany-dd813204@overview=current` 验证连通性。

## 未实测与限制

- 上述实现未在真实 OpenAny 服务上实测；验证环境仅能依据任务给出的 README 节选和 registry 信息。
- `search_apis`、`get_api`、`openany_overview` 的输入参数与返回结构来自公开 README 的能力描述，完整工具 Schema 未包含在节选中。实现中 `get_api` 使用 `{ id }`，并对常见的结构化返回、文本 JSON 返回和 `api`、`model`、`item` 包装做了兼容；如果上游实际 Schema 或字段名不同，需要按真实响应调整。
- 示例引用中的 `coingecko`、`gpt-4o` 用于表达引用格式；实际可用 ID 以 `search_apis` 返回的目录条目为准。
- 搜索只读取 `search_apis` 的当前返回页，没有实现上游分页游标；结果数量受 `recallLimit` 和内部上限 50 约束，上游未返回 ID 的行会被忽略。
- 未实现付费 API 执行、模型推理、账户余额读取以及需要 API key 的个人数据能力，因此不覆盖加密取价等实际业务执行场景。
