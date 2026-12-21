# Besidka ASG 适配器（besidka-405483e5）

## 适配范围

- 平台：Besidka（`https://besidka.com`）
- 上游 MCP 端点：`https://besidka.com/mcp`，传输类型为 Streamable HTTP
- 适配器标识：`besidka-405483e5`
- 对外能力：一个搜索能力，以及 `chat`、`project`、`file`、`model` 四类业务对象的按引用读取
- 所有上游访问都通过 `ctx.mcp.call` 完成，且只执行读取操作，不创建、修改、删除或导出数据

## 业务对象与地址

| 对象 type | 地址格式 | 业务输入 | 上游工具（绑定名） | 必要转换与输出 |
| --- | --- | --- | --- | --- |
| `chat` | `besidka-405483e5@chat=<slug>` | 会话 slug，来自已知链接或搜索结果 | `get_chat`（`besidka_405483e5_get_chat`），参数 `{ slug }` | 从上游响应中取 `chat` 字段，或取 `data` 内层对象；返回 `{ type: "chat", data }`。若响应含 `projectId`、`project_id` 或 `project.id`，附加 `links.project` 指向项目对象，不预取项目 |
| `project` | `besidka-405483e5@project=<id>` | 项目 ID | `get_project`（`besidka_405483e5_get_project`），参数 `{ id }` | 取响应中的 `project` 或 `data` 内层对象；返回 `{ type: "project", data }` |
| `file` | `besidka-405483e5@file=<id>` | 文件 ID | `get_file`（`besidka_405483e5_get_file`），参数 `{ id }` | 取响应中的 `file` 或 `data` 内层对象；返回 `{ type: "file", data }`。若响应含项目标识，附加 `links.project` |
| `model` | `besidka-405483e5@model=<modelId>` | 模型 ID，例如 `openai/gpt-4o` | `list_models`（`besidka_405483e5_list_models`），参数 `{}` | 读取模型列表后按 `id` 做精确匹配，仅返回该模型对象；找不到时抛出 `OBJECT_NOT_FOUND`。调用者不需要知道列表接口，也不能通过传近似名称取首项 |

对象读取失败时按上游错误文本区分：认证或权限类错误标记为 `OBJECT_AUTH_REQUIRED`，未找到类错误标记为 `OBJECT_NOT_FOUND`，其余上游错误标记为 `OBJECT_UNAVAILABLE`；不会把错误响应当作业务对象返回。

## 搜索能力

- 搜索运行时身份：`group = "gateway.search"`、`name = "besidka-405483e5"`、`id = "gateway.search:besidka-405483e5"`，与 manifest 的 `search_engines[0].id` 一致。
- 业务输入：查询关键词 `query`，以及召回数量 `options.recallLimit`（内部限制在 1–50，缺省 20）。
- 上游工具：`search_chats`（绑定名 `besidka_405483e5_search_chats`），参数 `{ query, limit }`。
- 输出：单行文本候选数组，每项为 `{ ref, text }`；`ref` 指向可继续读取的 `chat` 对象，文本由标题和摘要合并并压缩为单行，避免被拆成多条候选。
- 未找到结果时返回 `{ ok: true, results: [] }`；上游或参数失败时返回 `{ ok: false, error: { kind: "api", message } }`。

## 部署方式

1. 将本目录的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录，扩展标识保持 `besidka-405483e5`。
2. 将 `gateway.yaml` 中 `search.sources` 下的五个来源以及 `extensions.besidka-405483e5.mcp_sources` 合并进网关配置。每个来源对应一个原生 MCP 工具，并标记为 `adapter_only: true`，不直接暴露给调用方。
3. 设置环境变量 `BESIDKA_MCP_AUTHORIZATION`，值为访问 `https://besidka.com/mcp` 所需的完整 `Authorization` 请求头，例如 `Bearer <访问令牌>`。不要把真实令牌写入配置文件或本说明。
4. 确保网关运行环境可访问 `https://besidka.com/mcp`，并已为该账号完成 Besidka 所需的登录或 OAuth 授权。

## 凭据与访问条件

Besidka MCP 面向账号数据（会话、项目、文件等），需要登录态或 OAuth 授权后的访问令牌。未提供凭据时读取会失败，适配器会返回 `OBJECT_AUTH_REQUIRED`，不会降级为匿名数据，也不会伪造对象。搜索同样需要凭据。

## 未实测与需要核对的内容

- 任务材料给出的仓库节选主要是 REST 路由树和与 MCP 业务无关的源码片段，没有包含 `https://besidka.com/mcp` 的 `tools/list` 结果、工具入参 Schema 或真实响应示例。
- 因此，`gateway.yaml` 中的上游工具名（`search_chats`、`get_chat`、`get_project`、`get_file`、`list_models`）及 `index.mjs` 中的参数名和响应字段解析，属于按现有证据和常见命名方式完成的实现，本次未在真实账号下实测。
- 部署时应先用具备凭据的环境查看上游实际工具清单与 Schema；若工具名、参数名或响应包裹字段不同，只需同步调整 `gateway.yaml` 中对应的 `tool`、`index.mjs` 中对应的调用参数与 `unwrap`/`extractList` 字段，不需要改变对外对象地址和搜索结构。
- 本次没有可用于免登录验证的公开示例；所有示例地址只展示格式，不是预置的可用账号数据。
- 仓库中还包含其他资源（如记忆、设置、提供方密钥指南等），材料未提供其 MCP 工具证据，本适配器未声明这些对象，避免把未查证接口包装成业务能力。
