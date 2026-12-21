# Pocket Archive 适配器（pocket-archive-a4f93d7e）

本适配器把 Pocket Archive 的文档检索与读取能力暴露为两个业务对象：`document` 和 `contract`，以及一个搜索入口。只读访问上游，不提供上传、修改、删除、集合管理或 Attention 管理能力。

## 业务能力

### 搜索

- 输入：`query`（必填，非空字符串）；`options.recallLimit`（可选，正整数，默认 20，用于限制返回候选数量）。
- 输出：`{ ok, latencyMs, results }`。成功时 `results` 为候选数组，每项包含 `ref` 和单行 `text`。
- 候选引用格式：
  - `pocket-archive-a4f93d7e@document=<documentId>`
  - `pocket-archive-a4f93d7e@contract=<documentId>`
- 如果上游结果中的文档类型字段为 `contract`（不区分大小写），生成 `contract` 引用；否则生成 `document` 引用。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

### 读取 document

- 地址：`pocket-archive-a4f93d7e@document=<documentId>`。
- 输入只有地址中的文档 ID，可直接冷启动读取，不依赖先搜索。
- 输出：`{ type: "document", data }`，`data` 为上游 `get_document` 返回的文档对象。
- 文档 ID 不存在时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`。

### 读取 contract

- 地址：`pocket-archive-a4f93d7e@contract=<documentId>`。
- 先读取同一文档，再校验其文档类型是否为 `contract`。
- 是合同类文档时输出 `{ type: "contract", data }`；不是合同时抛出 `OBJECT_NOT_FOUND`。
- 地址格式错误时抛出 `OBJECT_INVALID_REF`。

## 上游工具与中间转换

| 私有绑定 | 上游工具 | 用途 | 必要转换 |
| --- | --- | --- | --- |
| `pocket_archive_search_documents` | `search_documents` | 搜索候选 | 只传 `query`；从 `structuredContent.result` 或文本 JSON 中解析结果数组；从结果项取 `id`、`document_id` 或 `documentId`；拼接标题与摘要为单行文本；按文档类型生成 `document` 或 `contract` 引用 |
| `pocket_archive_get_document` | `get_document` | 读取指定文档 | 将 ref 中的文档 ID 转为 `document_id` 参数；解析 `structuredContent.result`；若结果包裹在 `document` 字段下则解包 |

上游成功结果按仓库 Skill 说明从 `structuredContent.result` 读取；兼容直接返回对象或文本 JSON 的情况。上游 `isError: true` 会被转换为异常；错误信息包含 401、403、OAuth、token、unauthorized、forbidden 时映射为 `OBJECT_AUTH_REQUIRED`，包含 404 或 not found 时映射为 `OBJECT_NOT_FOUND`。

搜索只调用 `search_documents` 的关键词查询，不传递文档类型、标签、日期、供应商或金额筛选参数；筛选和跨结果组合由 Agent 在 Python 中完成。适配器不会自动读取搜索命中的文档详情，也不会预取关联对象。

## 部署

1. 将本目录四个文件作为 ASG V1 扩展包部署，入口为 `index.mjs`，适配器 ID 为 `pocket-archive-a4f93d7e`。
2. 在网关配置中保留 `gateway.yaml` 的两个私有来源绑定，并确保 `extensions` 键严格为 `pocket-archive-a4f93d7e`。
3. 上游为远端 Streamable HTTP 服务：`https://api.pocketarchive.io/mcp`，不需要安装本地 npm 包。

## 凭据要求

- 上游需要 Pocket Archive 账号并完成 OAuth 授权，只读访问需要 `archive:read` scope；写入 scope 与本适配器无关。
- 本适配器只通过 `ctx.mcp.call` 调用网关绑定，不自行执行 OAuth 浏览器流程。
- `gateway.yaml` 使用 `Authorization: "env:POCKET_ARCHIVE_AUTHORIZATION"`。环境变量 `POCKET_ARCHIVE_AUTHORIZATION` 必须提供完整的 Authorization 头值，例如包含 `Bearer ` 前缀的访问令牌；仅填裸令牌不会自动补前缀。
- 如果网关支持原生 OAuth 连接管理，可由网关完成授权并把令牌注入上述环境变量；否则需要由运维从合规的 OAuth 客户端获取令牌后注入。不要在仓库或配置文件中写入实际凭据。
- 无凭据时上游会返回鉴权错误，读取和搜索会失败，不会产生伪造数据。

## 未实测与假设

- 本环境没有可用的 Pocket Archive 凭据，未对真实上游执行搜索或读取，因此没有已验证的无凭据成功示例。`examples` 中的 `doc_123` 只是地址格式占位，不代表真实存在的文档。
- 任务节选没有提供 `search_documents` 与 `get_document` 的完整输入 Schema。实现依据工具说明和 Skill 文档，假设搜索参数名为 `query`，单文档读取参数名为 `document_id`，文档 ID 为不含空白和等号的字符串。
- 合同判定假设上游文档对象在 `document_type`、`documentType`、`type` 或 `fields.document_type` 中给出类型值 `contract`。如果实际字段不同，`contract` 读取会返回 `OBJECT_NOT_FOUND`，需要依据真实 Schema 调整字段映射。
- 搜索结果列表字段假设为 `results`、`documents`、`items` 或 `hits` 之一，或直接为数组；结果项 ID 假设为 `id`、`document_id` 或 `documentId` 之一。若上游实际结构不同，需要调整解析逻辑。
- 未实现上游的分页列表、OCR 分页文本、原文下载链接、集合、Attention 项或任何写操作。
