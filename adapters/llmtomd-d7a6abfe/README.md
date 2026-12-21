# LLMtoMD 文档库适配器

## 上游与地址

- 上游服务：LLMtoMD（MCP Registry 标识 `com.llmtomd/llmtomd`，版本 `1.0.10`）
- 上游仓库：<https://github.com/codeshoel/llmtomd-mcp>
- MCP 地址：`https://mcp.llmtomd.com/mcp`
- 传输方式：Streamable HTTP
- 适配器 ID：`llmtomd-d7a6abfe`

## 提供的对象与搜索

- `llmtomd-d7a6abfe@document=<document_id>`：定位账户文档库中的一篇文档，调用上游 `get_document` 并规范化返回内容，优先保留 `markdown` 全文。
- 搜索：`gateway.search:llmtomd-d7a6abfe`，调用上游 `search_documents`，将命中的文档转换为 `document` 引用，供后续 `resolve` 冷启动读取。
- 未单独声明 `audio`、`pdf`：它们是 LLMtoMD 支持转换的输入格式，文档中未说明其构成可独立寻址的上游资源；转换结果统一落在文档库中，因此以 `document` 为业务对象。

## 凭据要求与部署

- 上游是托管服务，使用 OAuth 2.1（PKCE + 动态客户端注册）并要求登录 LLMtoMD 账户；文档未提供免登录的公开读取工具，也没有静态 API Key。
- `gateway.yaml` 使用远端 HTTP 传输，未写入任何凭据。网关需具备完成 OAuth 授权并把访问令牌用于上游请求的能力；仅靠 `env:NAME` 静态请求头不能完成交互式登录。
- `get_document` 与 `search_documents` 均需授权，未授权时会抛出 `OBJECT_AUTH_REQUIRED` 或返回搜索失败信息。

## 接口约定与未实测情况

- 所给节选只列出工具名称和用途，没有附带 `tools/list` 的完整输入、输出 JSON Schema。当前实现按文档语义使用 `get_document({ document_id })`、`search_documents({ query, limit })`，并对常见返回包装（`document`、`data`、`results`、`documents`、`items`）和常见 ID 字段做规范化；如上游实际 Schema 字段不同，应以实时工具定义为准调整。
- 未在真实 LLMtoMD 账户和 OAuth 回调环境中实测，因此文档 ID 示例仅表示 UUID 形式的地址格式，不代表已存在的文档；搜索字段、分页和精确错误文本也尚未端到端验证。
- 适配器只调用只读的 `get_document` 和 `search_documents`，不调用转换、上传、保存、任务范围或任何写操作。
