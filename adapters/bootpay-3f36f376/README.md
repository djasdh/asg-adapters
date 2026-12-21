# Bootpay 开发文档适配器

- 适配器 ID：`bootpay-3f36f376`
- 上游：Bootpay MCP（`ai.bootpay/mcp`，仓库 `bootpay/bootpay-mcp`，版本 2.21.0）
- 上游地址：`https://mcp.bootpay.ai/mcp`（Streamable HTTP，公开文档端点）
- 业务对象：`document`，引用格式为 `bootpay-3f36f376@document=<id>`
- 能力：按文档 ID 冷启动调用上游 `get_doc` 工具读取文档正文，无需先搜索或建立会话。

## 部署与凭据

网关片段通过 HTTP 直连 `https://mcp.bootpay.ai/mcp`，仅绑定只读工具 `get_doc`。响应中的 `structuredContent` 优先解析；否则取 `text` 内容，尝试解析为 JSON，失败则作为纯文本正文。返回对象包含文档 `id` 与正文。不调用任何写操作，也不需要 `Authorization` 头或任何凭据。上游 README 说明 HTTP 端点仅提供 Docs 文档工具；其余 Admin、알림톡、Commerce 工具不在本适配器范围内。

## 未实测情况

本适配器未实际联网验证：`get_doc` 的输入参数名按 `{ id }` 传递，文档 ID 的格式与实际示例值 `getting-started` 均为依据上游 README 中“search_docs → get_doc”流程所作的推断，未获得该工具的完整输入 Schema。若上游要求其他参数名（如 `docId`）或文档 ID 并非该形式，需按实际 Schema 调整后再部署。上游错误会被抛出，不会作为文档对象返回。
