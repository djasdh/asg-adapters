# rationalbloks-e1c4ac45

RationalBloks 单源适配器，对外只提供项目/API 检索、API 项目读取、项目 Schema 读取和部署任务读取四类业务能力。平台身份是 `rationalbloks-e1c4ac45`，上游身份是 RationalBloks MCP（`com.rationalbloks/mcp`，包 `rationalbloks-mcp@0.18.3`），两者分开命名。

## 业务输入

### 搜索 `gateway.search:rationalbloks-e1c4ac45`

- 输入：`query` 关键词字符串；可选的 `options.recallLimit` 限制返回条数。
- 行为：调用上游 `list_projects`，在返回的项目列表上按关键词做本地过滤；不调用写入工具，不预取项目详情。
- 输出：`results` 数组，每项包含 `ref`（如 `rationalbloks-e1c4ac45@api=<project_id>`）和单行 `text`（项目名称、ID、类型、描述）。
- 失败：返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

### 对象读取

- `rationalbloks-e1c4ac45@api=<project_id>`：调用上游 `get_project`，参数为 `{project_id}`，返回 `type:"api"` 的项目对象，并提供 `links.schema`。
- `rationalbloks-e1c4ac45@schema=<project_id>`：调用上游 `get_schema`，参数为 `{project_id}`，返回 `type:"schema"` 的 JSON Schema 对象，并提供 `links.api`。
- `rationalbloks-e1c4ac45@deployment=<job_id>`：调用上游 `get_job_status`，参数为 `{job_id}`，返回 `type:"deployment"` 的任务记录；仅当上游结果中带有 `project_id` 或 `projectId` 时，附加 `links.api` 和 `links.schema`，不猜测或伪造关联 ID。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 必要转换 |
| --- | --- | --- |
| 搜索 | `list_projects` | 从上游返回的数组或 `projects`/`items`/`data` 数组中提取项目；用 `id` 或 `project_id` 生成 `api` 引用；按关键词过滤并压成单行文本。 |
| 读取 API 项目 | `get_project` | 将地址中的 `project_id` 直接作为 `project_id` 参数；解析 `content[0].text` 中的 JSON 或 `structuredContent`。 |
| 读取 Schema | `get_schema` | 将地址中的 `project_id` 作为 `project_id` 参数；返回上游 Schema 原文，不裁剪、不组合。 |
| 读取部署任务 | `get_job_status` | 将地址中的 `job_id` 作为 `job_id` 参数；条件式生成项目与 Schema 链接。 |

错误处理：上游 `isError` 或鉴权相关错误映射为 `OBJECT_AUTH_REQUIRED`；非法地址为 `OBJECT_INVALID_REF`；空结果或空对象为 `OBJECT_NOT_FOUND`；其他读取失败为 `OBJECT_READ_FAILED`。搜索错误以 `{ok:false, error:{kind:'api'}}` 返回。

## 部署

`gateway.yaml` 为每个上游原生工具建立独立的 `adapter_only` 实例，均通过 `uvx rationalbloks-mcp@0.18.3` 以 stdio 启动，并注入 `RATIONALBLOKS_API_KEY`。`extensions.rationalbloks-e1c4ac45.mcp_sources` 列出全部四个实例。运行时需要可用的 `uvx`、Python 3.10+ 以及能访问 PyPI 和 RationalBloks 网关的网络。

## 凭据要求

需要 RationalBloks API Key，格式以 `rb_sk_` 开头，从 `https://rationalbloks.com/settings` 创建，通过环境变量 `RATIONALBLOKS_API_KEY` 提供。只读 key 即可完成本适配器的全部读取；无 key 时上游可以列出工具，但业务调用会失败并返回缺少 API Key 的说明。本文件不包含任何实际凭据。

## 未实测情况

- 未使用真实 API Key 实测任何工具调用，因此上游返回字段的完整形态未经验证。
- `get_project`、`get_schema`、`get_job_status` 的参数名 `project_id`、`job_id` 依据上游 README 与工具描述实现，未在真实网关上逐一验证。
- 上游项目 ID、任务 ID 的具体格式未在材料中给出；manifest 中 `project-id`、`job-id` 仅表示地址格式占位，不是伪造的真实对象 ID，实际使用时必须替换为搜索结果或上游返回的 ID。
- 搜索过滤在适配器本地完成，依赖 `list_projects` 返回完整项目列表；若上游分页或返回结构变化，需要根据实测结果调整。
- 未实测 `structuredContent` 是否出现；当前同时兼容 `structuredContent` 和 `content[0].text` 的 JSON 文本。
