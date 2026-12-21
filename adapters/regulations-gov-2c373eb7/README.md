# Regulations.gov 单源适配器

适配器 ID：`regulations-gov-2c373eb7`。本适配器只通过 `ctx.mcp.call` 以只读方式访问 Regulations.gov 上游 MCP，对外提供一个统一搜索能力和三个可按地址直接读取的业务对象：`regulation`、`comment`、`document`。

## 业务对象与地址

| 对象类型 | 业务含义 | 上游读取工具 | 地址格式 | 示例 |
|---|---|---|---|---|
| `regulation` | 联邦规制案卷（Regulations.gov docket） | `get_docket_detail` | `regulations-gov-2c373eb7@regulation=<docketId>` | `regulations-gov-2c373eb7@regulation=FAR-2023-0008` |
| `comment` | 公众评论 | `get_comment_detail` | `regulations-gov-2c373eb7@comment=<commentId>` | `regulations-gov-2c373eb7@comment=FAR-2023-0008-0023` |
| `document` | 规则文件 | `get_document_detail` | `regulations-gov-2c373eb7@document=<documentId>` | `regulations-gov-2c373eb7@document=FAR-2023-0008-0024` |

`regulation` 对应上游的 docket（规制案卷），不是法规正文。`resolve(address)` 只需要地址中的业务 ID，不依赖之前的搜索、会话或工具列表；知道 `docketId`、`commentId` 或 `documentId` 即可冷启动读取。

对象读取返回 `{type, data}`。当返回数据中明确出现关联对象 ID 时，额外返回 `links`，但不会预取关联对象：

- 读取 `document` 时，如果数据中有 `docketId` 或 `docket_id`，返回 `links.regulation`。
- 读取 `comment` 时，如果数据中有 `documentId` 或 `document_id`，返回 `links.document`；如果有 `docketId` 或 `docket_id`，返回 `links.regulation`。

## 搜索能力

- 清单中的搜索引擎 ID 与导出对象一致：`gateway.search:regulations-gov-2c373eb7`。
- 导出 `engine` 的 `group` 为 `gateway.search`，`name` 为 `regulations-gov-2c373eb7`，`id` 严格为 `gateway.search:<name>`。
- 搜索输入为 `query` 和 `options.recallLimit`。`query` 会转换为 Regulations.gov 上游的 `search_term`；`recallLimit` 控制最多返回的候选数，默认 10，范围 1–100。
- 为覆盖不同数据并避免把上游三个搜索工具逐个暴露为业务能力，一次搜索会并行调用上游的 `search_documents`、`search_comments`、`search_dockets`，均只读取第 1 页，`page_size` 为 `recallLimit` 夹取到上游允许的 5–100。随后按“文件、评论、案卷”顺序轮询合并并去重，返回候选列表，不读取详情。
- 每个候选为单行文本对象：`{ref, text}`。`ref` 可直接传给对象读取；`text` 包含对象类型、业务 ID 以及上游返回的标题、类型、日期、机构和摘要等字段，字段缺失时自动跳过，并压缩为单行。
- 搜索失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`，不会把上游错误伪装成空结果。

## 中间转换

`index.mjs` 只完成同一次读取所必需的解析和转换：

1. 解析 `regulation=<id>`、`comment=<id>`、`document=<id>` 地址，校验 ID 字符范围；未知或非法地址抛出 `OBJECT_INVALID_REF`。
2. 将对象类型映射到对应的上游详情工具和参数名：`docket_id`、`comment_id`、`document_id`。
3. 调用 `ctx.mcp.call`，优先读取 MCP 返回的 `structuredContent`；缺失时解析 `content` 中的 JSON 文本；上游 `isError` 转为异常，凭据或鉴权类错误标记 `OBJECT_AUTH_REQUIRED`。
4. 将搜索结果中的记录归一为 `{ref, text}`，仅从数据中提取可验证的关联 ID 生成 `links`。
5. 不对跨对象数据做分析、筛选、组合或导出；这些由调用方在获得候选和对象数据后自行决定。

## 部署与凭据要求

- 网关片段使用 PyPI 包 `regulationsgov-mcp` 的固定版本 `2.0.16`，通过 `uvx` 启动 stdio MCP 服务；部署环境需要可用的 `uvx`、Python 3.10+ 以及访问 PyPI 与 `api.regulations.gov` 的网络。
- Regulations.gov 的全部数据工具需要一个免费的 `api.data.gov` 密钥，并通过环境变量 `REGULATIONS_GOV_API_KEY` 提供给上游进程。`gateway.yaml` 中只使用 `env:REGULATIONS_GOV_API_KEY` 占位，不包含真实密钥。
- 未配置密钥时，上游数据读取会失败；适配器会把上游返回的凭据类错误标记为 `OBJECT_AUTH_REQUIRED`。本适配器不提供无凭据的数据读取兜底。
- 上游文档说明 hosted 远程服务已不再受支持，因此这里绑定本地 stdio 安装，而不依赖远程 hosted 地址。
- 网关的 `extensions` 键严格使用适配器 ID `regulations-gov-2c373eb7`；所有来源均为 `adapter_only`，且全部列入 `mcp_sources`。未暴露 `open_comment_periods`、`far_case_history` 等组合型工具，也未暴露 `get_access_status` 这类非业务状态工具。

## 未实测说明

本包未在具备 `REGULATIONS_GOV_API_KEY` 的真实环境中执行过在线验证，也未在本次编写中实际启动上游进程。示例 ID 来自上游源码中的格式示例。上游返回字段会原样保留在 `data` 中，适配器只对地址解析、搜索候选生成和关联 ID 提取做防御性处理；实际部署后应使用有效密钥确认 `search_documents`、`search_comments`、`search_dockets` 及其详情工具的成功响应和字段命名。
