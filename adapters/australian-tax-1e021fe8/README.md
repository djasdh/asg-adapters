# 澳大利亚税务资料适配器（australian-tax-1e021fe8）

本适配器对接 Australian Tax MCP 的托管服务，只暴露两个业务对象 `answer`（税务资料段落）和 `document`（完整文档），并提供一个检索入口 `gateway.search:australian-tax-1e021fe8`。

上游服务要求 OAuth 登录，没有无凭据即可读取的公开示例。

## 业务输入

### 1. 搜索

入口：`gateway.search:australian-tax-1e021fe8`。

业务输入只有查询文本 `query`：

- 类型：字符串，去除首尾空白后长度 1–2000。
- 示例：`working from home fixed rate method`、`TR 2021/1`、`instant asset write-off`。
- 网关传入的 `options.recallLimit` 映射为上游 `k`，默认 10，范围限制为 1–50。

本适配器没有暴露上游的 `source`、`ruling_series`、`include_old`、`pit` 等筛选参数；需要筛选时由 Agent 根据返回结果自行处理。

### 2. 读取段落 `answer`

地址格式：

`australian-tax-1e021fe8@answer=<chunk_id>`

`chunk_id` 直接使用上游标识，形如 `<doc_id>#<ord>`。

实际示例：

`australian-tax-1e021fe8@answer=legis:c2004a05138/40-25#0`

### 3. 读取文档 `document`

地址格式：

`australian-tax-1e021fe8@document=<doc_id>`

`doc_id` 直接使用上游标识，形如 `legis:c2004a05138/8-1` 或 `ato:<路径>`。

实际示例：

`australian-tax-1e021fe8@document=legis:c2004a05138/8-1`

## 业务输出

### 搜索输出

搜索调用上游 `search`，把每个命中段落转换为一个 `answer` 候选：

- `ref`：`australian-tax-1e021fe8@answer=<chunk_id>`。
- `text`：单行文本，包含标题、标题路径、文档类型、发布时间、非现行状态和段落原文；换行会折叠为空格，避免被拆成多个候选。
- 丢弃没有有效 `chunk_id` 的命中。
- 上游失败或参数非法时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

### `answer` 输出

调用上游 `get_chunks`，请求 `{chunk_ids:[chunk_id]}`，从返回的 `chunks` 中取出 `chunk_id` 完全相等的记录作为 `data`。

`data` 包含段落自身字段：`chunk_id`、`doc_id`、`ord`、`text`、`heading_path`、`title`、`url`、`doc_type`、`published_at`；上游有提供时还可能有 `doc_status`、`income_years` 等字段。

顶层 `links.document` 指向该段落所属的完整文档：

`{ref:"australian-tax-1e021fe8@document=<doc_id>", text:"文档标题"}`

未找到段落时抛出 `OBJECT_NOT_FOUND`。

### `document` 输出

调用上游 `get_doc`，请求 `{doc_id}`，`data` 保留上游结果：

- `doc`：文档元数据。
- `text`：按阅读顺序排列的全文。
- `chunk_count`：段落总数。
- `truncated`：全文是否被截断。
- `anchors`：文档内部章节锚点。

未请求 `include_citations`，因此不预取或附带入站、出站引用列表。文档过长且 `truncated:true` 时，后续内容需要由 Agent 另行决定是否使用其他能力读取；当前只声明了按 `chunk_id` 精确读取 `answer` 的能力。

未知文档由上游的 `Document not found` 映射为 `OBJECT_NOT_FOUND`。

## 上游工具及必要转换

| 业务能力 | 上游工具 | 上游输入 | 转换 |
|---|---|---|---|
| 搜索候选 | `search` | `{query, k}` | `k` 由 `recallLimit` 限制到 1–50；`hits[].chunk_id` 转为 `answer` 引用；`hits[]` 转为单行 `text` |
| 读取段落 | `get_chunks` | `{chunk_ids:[chunk_id]}`，不传 `neighbours` | 按 `chunk_id` 精确匹配一条记录；用其 `doc_id` 生成 `links.document` |
| 读取文档 | `get_doc` | `{doc_id}`，不传 `include_citations` | 校验 `doc` 为对象且 `text` 为字符串后原样返回 |

错误处理：

- 上游返回 `isError` 时，从 `structuredContent.message` 或文本内容中的 JSON `message` 提取错误信息。
- 上游抛出的异常及 MCP 错误统一转为带 `code` 的错误。
- 包含 401、未认证、登录、OAuth、无效或撤销令牌等信息的错误映射为 `OBJECT_AUTH_REQUIRED`。
- 包含 not found、文档不存在等信息的错误映射为 `OBJECT_NOT_FOUND`。
- 包含额度耗尽、限流、429 等信息的错误映射为 `OBJECT_RATE_LIMITED`。
- 其余上游错误映射为 `OBJECT_UPSTREAM`。
- 地址格式或标识格式非法时抛出 `OBJECT_INVALID_REF`。

引用地址中的 `chunk_id` 与 `doc_id` 保持上游原始写法，不做 URL 编码；其中的斜杠、冒号和井号由适配器按原始字符串解析。

## 部署

1. 运行环境需要 Node.js 22 或更高版本，因为上游 npm 客户端要求 `node >= 22`。
2. `gateway.yaml` 为 `search` 工具 `get_chunks`、`get_doc` 分别绑定了私有实例 `ato_search`、`ato_get_chunks`、`ato_get_doc`，三者都通过 `npx -y ato-mcp@2.3.2` 启动官方 stdio 代理。
3. 扩展键严格使用 manifest 的 `adapterId`：`australian-tax-1e021fe8`。
4. 三个上游工具实例都列在 `extensions.australian-tax-1e021fe8.mcp_sources` 中。
5. 启动超时设置为 60 秒，为首次 OAuth 交互留出时间；实际网关可按环境调整。
6. 不要把远端地址直接配置成无认证的普通 HTTP 源：托管端点 `https://api.ato-mcp.com.au/mcp` 需要 OAuth 流程，官方 `ato-mcp` 代理会通过内置的 `mcp-remote` 完成浏览器登录、令牌缓存和刷新。

## 凭据要求

- 需要拥有可用的 Australian Tax MCP 账户，并完成 OAuth 授权。
- 首次通过 `ato-mcp` 连接时会在本机打开浏览器进行登录；授权信息缓存于运行用户主目录下的 `~/.mcp-auth`，之后自动刷新。
- 若网关运行在无浏览器的环境中，需要先在具备交互条件的环境中完成登录，或以其他方式准备好该 OAuth 缓存；本适配器不提供伪造凭据或绕过登录的路径。
- 认证方式是 OAuth，不是静态 Bearer Token。上游自 v2.0.0 起已移除 `ATO_MCP_TOKEN`，因此没有可用的 `Authorization: env:NAME` 配置；本包也不需要任何明文密钥环境变量。
- 免费账户每 30 天有 25 次语料库查询额度；`search`、`get_chunks`、`get_doc` 都会消耗查询额度，额度耗尽时上游会返回 `lookup_limit_reached`，适配器映射为 `OBJECT_RATE_LIMITED`。

## 未实测情况与依据

- 编写环境中没有 ATO MCP 的有效登录凭据，因此没有对线上服务执行真实调用。
- 示例引用 `legis:c2004a05138/40-25#0` 和 `legis:c2004a05138/8-1` 取自上游公开工具文档中的示例；它们是否能被当前生产语料库直接读取尚未实测。
- OAuth 代理在网关托管环境中的首次登录交互、缓存目录挂载和 60 秒启动超时是否足够，需要在实际部署时验证。
- 错误码映射依据上游文档中的错误描述和常见 OAuth/额度提示文本实现，未通过真实 401、额度耗尽或限流响应做端到端验证。
- 上游响应形态依据仓库中的 `docs/tools.md` 和 `packages/mcp` 说明实现；托管服务后续变更可能导致字段或错误信息变化。
- 本适配器提供税务资料检索基础设施，不构成税务建议。
