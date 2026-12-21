# Safety API 文档适配器（safety-65f534ed）

## 上游与范围

- 上游 MCP：`ai.foreverlearning/safety`，标题为 Safety API。
- 上游地址：`https://developers.foreverlearning.ai/mcp/safety`，传输方式为 Streamable HTTP。
- 上游仓库：`foreverlearning-engineering/learn-mcp`，子目录 `packages/safety-mcp`。
- 该上游是托管的开发者文档服务，不是 Safety API 业务数据接口。其已公开的工具为 `safety_guide`、`safety_contract`、`safety_kit`、`safety_starter_file`、`safety_search`，均只读文档，不要求 API key，也不会向 Safety 业务 API 发起请求。
- 因此本适配器只提供文档对象和文档搜索，不把注册表中的 `api`、`chat`、`message`、`model` 伪装成可查询的业务对象；这些业务数据没有可用的上游工具证据。

## 对象地址

- `safety-65f534ed@guide=default`：调用 `safety_guide` 读取完整集成指南。
- `safety-65f534ed@contract=default`：调用 `safety_contract` 读取完整 OpenAPI 契约。
- `safety-65f534ed@kit_catalog=all`：调用 `safety_kit` 读取全部已公开套件的目录。
- `safety-65f534ed@search=<base64url查询词>.<序号>`：调用 `safety_search` 后按行取第 N 条结果（序号从 0 开始，最多 99）。例如 `safety-65f534ed@search=U2FmZXR5IEFQSQ.0` 对应查询 `Safety API` 的第一条结果。该引用不保存历史快照，每次解析都会重新查询上游；上游文档顺序变化时同一序号的内容可能变化。

`kit_catalog` 只表示套件目录，不伪造单个套件 ID，也不提供未证实的套件文件地址。

## 搜索

搜索入口为 `gateway.search:safety-65f534ed`。它把查询词传给 `safety_search`，将上游返回的文本、`text` 字段、结果数组或常见 `results`/`items`/`matches`/`hits` 数组拆成单行候选，并为每条结果生成可解析的 `search` 引用。空白查询、上游错误和过长查询返回 `ok: false`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交给 ASG 网关，并合并 `gateway.yaml` 片段。远端地址已固定，不需要本地进程、npm 包、stdio 命令或额外环境变量。上游没有发布可直接运行的公开 npm 包，文档明确为 hosted only，因此不要改成 `npx` 启动。

## 凭据要求

不需要凭据。不要向该公开文档端点发送 API key；`gateway.yaml` 中也没有 `env:` 占位。

## 未实测与限制

- 未在真实网络上实测该托管端点、工具返回字段或搜索结果格式；实现按已公开的工具名、只读无凭据属性和返回内容做兼容解析。
- `safety_guide`、`safety_contract`、`safety_kit` 的无参调用依据公开说明“读取整个指南/全部契约/全部套件”实现；若上游改变无参行为，将按上游错误或空内容报错。
- 未适配 `safety_starter_file` 与资源 `safety://snapshot`：材料没有给出可验证的真实套件 ID、文件路径或稳定资源读取方式，因此不生成不可解析的引用。
- 搜索候选的拆分取决于上游文本形态；结构化响应若不在已知数组字段中，可能整体作为一条结果返回。
