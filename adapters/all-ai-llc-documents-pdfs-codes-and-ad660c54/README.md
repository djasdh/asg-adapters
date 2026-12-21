# All AI 工具目录适配器

## 上游
- 上游：`com.allaiforms/allai-api`（All AI LLC API: documents, PDFs, codes and data），仓库 `aifusionone/allai-mcp`。
- 地址：`https://allai-api.allaihq.workers.dev/mcp`，Streamable HTTP。
- 适配器身份：`all-ai-llc-documents-pdfs-codes-and-ad660c54`。

## 对象与能力
- `api`：目录中的单个工具条目，地址形如 `all-ai-llc-documents-pdfs-codes-and-ad660c54@api=markdown_to_pdf`。通过免费工具 `list_paid_tools` 冷启动读取并精确匹配名称，不依赖先前搜索或会话。
- `catalog`：全部工具条目的集合，地址 `all-ai-llc-documents-pdfs-codes-and-ad660c54@catalog=all`。
- 搜索：`gateway.search:all-ai-llc-documents-pdfs-codes-and-ad660c54`，在目录内按名称与说明做本地关键词过滤，返回可解析的 `api` 引用。
- 未声明 `document` / `pdf` 对象：上游的 PDF、发票、表单填充、合并拆分等均为按次计费的生成类操作，不提供按 ID 只读查询的文档资源；适配器保持只读，不调用这些写操作。

## 部署
将 `gateway.yaml` 片段合入网关配置：`search.sources` 绑定免费目录工具 `list_paid_tools`，`extensions` 下挂载本适配器。`index.mjs` 与 `asg-extension.json` 放在适配器目录中。

## 凭据要求
- 当前仅调用免费的 `list_paid_tools`，按上游文档可使用免费试用，无需 API Key 或请求头，因此网关片段未配置 `headers`。
- 如需改用付费工具，需在上游获取 API Key 并配置 `Authorization: env:ALLAI_API_KEY` 一类占位符；本仓库不包含任何实际凭据，也未接入付费调用。

## 未实测说明
- 未在真实网关中实测。上游文档只给出 `list_paid_tools` 的工具名与免费属性，未提供其响应 Schema；实现按常见字段（`tools`、`items`、`data`、`results`、`catalog`、`paid_tools`、`matches`，含一层嵌套）兼容解析，并对条目字段 `name`/`tool`/`id`/`tool_name` 做归一化。
- 若上游实际响应结构或工具名与文档不同，解析会返回明确错误而非伪造数据；此时需按实际 Schema 调整 `extractList` 与 `normalizeTool`。
- 上游默认端点声称包含 30 个工具，完整目录位于 `/mcp/all`；本适配器只依赖免费目录工具，不假设目录规模或分页行为。
- 搜索为本地过滤，不调用 `search_catalog`，避免猜测其参数名。
