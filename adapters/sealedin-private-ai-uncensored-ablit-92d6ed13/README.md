# SealedIn 私有 AI 模型目录与官方文档适配器

## 适配器身份

- 平台扩展包 ID / manifest `id`：`sealedin-private-ai-uncensored-ablit-92d6ed13`
- manifest `api_version`：`2`
- 提供能力：`search`
- 对象类型：`model`、`price`、`route`、`document`
- 入口：`index.mjs`

`gateway.yaml` 的 `extensions` 键严格等于上述 adapterId，未作下划线或别名改写。

## 上游证据与工具绑定

上游为公共 Streamable HTTP MCP 端点 `https://sealedin-mcp.vercel.app/mcp`，公开发现不需要登录或密钥。实现只通过 `ctx.mcp.call` 只读调用以下上游工具：

| 上游工具 | 用途 | 适配器中的业务能力 |
| --- | --- | --- |
| `sealedin_list_models` | 按关键词检索公开模型目录，支持 offset/limit | 搜索的模型候选来源 |
| `sealedin_get_model` | 按精确公开模型 ID 读取当前模型详情 | `model`、`price`、`route` 对象的读取 |
| `sealedin_read_docs` | 按主题和字符偏移读取官方文档 | `document` 对象及后续分页 |
| `sealedin_search_docs` | 搜索官方文档段落并返回摘要与来源 URL | 搜索的文档候选来源 |

未接入 `sealedin_get_balance` 和 `sealedin_chat`：前者需要私有密钥与账户数据，后者是显式启用的计费推理，不属于公开只读原子能力；远端公共发现端点本身也不接受密钥或执行推理。

## 业务输入、输出与转换

### 搜索 `gateway.search:sealedin`

- 输入：必填查询字符串 `query`；可选 `options.recallLimit`，解析为 1 到 50 的整数，缺省 10；空查询返回 `{ok:false,error.kind:"invalid"}`。
- 上游调用：并行调用 `sealedin_list_models`（query 截取上游长度上限 100，`offset:0`，`limit` 不超过 100）和 `sealedin_search_docs`（query 至少 2 字符，截取上限 200）。
- 转换：模型结果映射为 `model` 候选引用；每条模型文本合并为单行，包含模型 ID、名称、输入/输出每百万 token 价格与上下文上限。文档结果只接受已知主题，按主题去重（保留上游排序中的首个摘要），映射为 `document` 候选引用，文本为“主题: 摘要”的单行内容。合并后按 `recallLimit` 截断。
- 失败策略：任一来源成功即可返回其候选；两个来源都失败时返回 `{ok:false,latencyMs,error:{kind:"api",message}}`。工具返回的 `isError` 或无效 JSON 都会被拒绝，不会把工具错误当作搜索结果。

### `model`

- 地址格式：`sealedin-private-ai-uncensored-ablit-92d6ed13@model=<模型ID>`，模型 ID 必须为 1 到 300 个非空白、非 `@` 字符。
- 上游调用：`sealedin_get_model({model:<模型ID>})`。
- 输出：`data` 为上游模型详情，校验 `id` 与请求一致、名称、提供方、上游标识、正数 token 上限、非负价格、路由成员形状以及 `has_abliterated_route`、`route_note`、`verification` 字段。
- `links`：`price` 指向同一模型的 `price` 对象，`route` 指向同一模型的 `route` 对象；仅提供引用，不预取。
- 错误：上游明确返回未知模型文本时抛出 `OBJECT_NOT_FOUND`；其他上游/网络/校验失败抛出 `OBJECT_UNAVAILABLE`；地址不合法抛出 `OBJECT_INVALID_REF`。

### `price`

- 地址格式：`sealedin-private-ai-uncensored-ablit-92d6ed13@price=<模型ID>`。
- 中间转换：调用 `sealedin_get_model` 读取同一精确模型，提取输入/输出单价并规范为数字。
- 输出：`data` 包含 `model_id`、`name`、`provider`、`input_usd_per_mtok`、`output_usd_per_mtok`、`currency:"USD"`、`unit:"per_million_tokens"`。
- `links`：`model` 指向模型详情，`route` 指向路由对象。
- 错误语义与校验同上。

### `route`

- 地址格式：`sealedin-private-ai-uncensored-ablit-92d6ed13@route=<模型ID>`。
- 中间转换：调用 `sealedin_get_model`，提取提供方、上游标识、有序成员列表、`has_abliterated_route`、路由说明和验证说明；不自行推断模型权重或备用成员。
- 输出：`data` 包含 `model_id`、`provider`、`upstream_id`、`has_abliterated_route`、`route_note`、`verification`、`members`（每项为 `provider` 与 `upstream_id`）。
- `links`：`model` 指向模型详情，`price` 指向价格对象。
- 错误语义与校验同上。

### `document`

- 地址格式：`sealedin-private-ai-uncensored-ablit-92d6ed13@document=<主题>[;offset=<字符偏移>]`。主题限于上游证据中的固定集合：`agents`、`api`、`privacy`、`trust`、`models`、`uncensored`、`abliterated`；省略 offset 时为 0。
- 上游调用：`sealedin_read_docs({topic, offset, length:12000})`。
- 输出：`data` 包含 `topic`、`url`、`offset`、`text` 当前分页正文和 `next_offset`。
- 翻页：仅当上游 `next_offset` 非 null 时，在 `links.next` 给出 `@document=<主题>;offset=<next_offset>` 引用；不自动预取下一页。
- 错误：未知主题、非法偏移或地址格式错误抛出 `OBJECT_INVALID_REF`；正文/分页字段不符合上游响应时抛出 `OBJECT_UNAVAILABLE`。

## 部署与凭据要求

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展源目录，由平台按 V2 manifest 加载；`gateway.yaml` 中四个 `mcp` 源分别绑定一个真实上游工具，全部标记 `adapter_only` 并列入对应扩展的 `mcp_sources`。
- 上游传输为远端 Streamable HTTP，不需要本地 npm 包、Node 启动命令或环境变量；单次上游调用超时设为 30000 毫秒。
- 凭据要求：无。公开发现端点明确拒绝 `Authorization` 请求头和查询参数；配置中不得注入 `SEALEDIN_KEY`，适配器也不会发送密钥或账户信息。
- 可取消性：`index.mjs` 仅使用 `ctx.mcp.call(tool,args)` 的两参数接口，未假设可向调用层传递取消信号。

## 未实测情况与限制

- 本次实现依据给定仓库快照中的 MCP 服务器源码、工具 Schema 和测试目录数据编写，未在运行中的 ASG 网关或真实网络环境中执行端到端验证。
- manifest 与 README 中的模型示例取自仓库的目录样例（其中标注的列表日期为 2026-12-14），实际线上目录可能已增删模型或调整价格；若示例模型被移除，对应对象读取会如实返回 `OBJECT_NOT_FOUND`，可通过搜索重新发现候选。
- 搜索同时依赖远端模型列表与文档搜索；公共端点存在按实例的请求频率限制，且单个工具故障时搜索只返回另一个成功来源的候选。
- `route` 中的 abliterated 标记仅反映上游目录字段，不代表适配器独立验证模型权重或推理行为；文档内容仅作为参考数据返回。
