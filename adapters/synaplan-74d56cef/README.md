# Synaplan 适配器（synaplan-74d56cef）

## 业务能力

本适配器只暴露两类只读原子能力：

1. **搜索**：`engine.id = gateway.search:synaplan-74d56cef`
   - 输入：`query`（必填）、`options.recallLimit`（召回数量，限制在 1–20，默认 10）。
   - 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
   - 每条结果是一行文本 `text`，`ref` 形如 `synaplan-74d56cef@document=101`。
   - 失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
   - 当前只对文档执行语义检索，不返回会话或工作区候选。

2. **对象读取**：`resolve(address, options, ctx)`
   - `synaplan-74d56cef@document=<id>`：读取指定文档。
   - `synaplan-74d56cef@chat=<id>`：读取指定会话。
   - `synaplan-74d56cef@workspace=<id>`：读取指定工作区。
   - 返回 `{ type, data }`，`data` 是上游对象解包后的 JSON 对象。
   - 地址格式错误抛出 `OBJECT_INVALID_REF`；凭据/鉴权错误抛出 `OBJECT_AUTH_REQUIRED`；上游明确不存在时抛出 `OBJECT_NOT_FOUND`；其他上游失败抛出 `OBJECT_UPSTREAM_ERROR`。
   - 不依赖之前的搜索、工具列表、会话或对话，已知合法 ID 可直接冷启动读取。

## 上游工具与中间转换

固定上游为 Synaplan 的 MCP 远程端点 `https://web.synaplan.com/mcp`，使用 `X-API-Key` 请求头鉴权。

| 适配器逻辑源 | 上游 MCP 工具 | 传给上游的参数 | 转换说明 |
| --- | --- | --- | --- |
| `synaplan_search_documents` | `search_documents` | `{ query, limit }` | 从 `results` / `documents` / `items` / `hits` 或顶层数组中逐条提取 `id`（兼容 `document_id`、`doc_id`、`file_id`）；标题与 `snippet` / `content` / `summary` / `text` 合并为单行文本，并生成 `document` 引用。 |
| `synaplan_get_document` | `get_document` | `{ id }` | 解析返回对象，优先解包同名 `document`，其次 `data`、`result`。 |
| `synaplan_get_chat` | `get_chat` | `{ id }` | 解析返回对象，优先解包同名 `chat`，其次 `data`、`result`。 |
| `synaplan_get_workspace` | `get_workspace` | `{ id }` | 解析返回对象，优先解包同名 `workspace`，其次 `data`、`result`。 |

响应解析规则：

- 优先使用 MCP 的 `structuredContent`；
- 否则读取 `content` 中第一个 `type: "text"` 的文本并尝试 `JSON.parse`；
- 解析失败的非空文本包装为 `{ text }`；
- `isError` 为真或空内容视为失败，不把工具错误当作业务对象。

本适配器不预取关联对象，也不在搜索后自动读取文档全文；后续读取由 Agent 根据返回的 `ref` 调用 `resolve`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录，由网关按 ASG 0.6.2 加载。`gateway.yaml` 的 `extensions` 键必须保持为 `synaplan-74d56cef`，并与 `search.sources` 中的源一致。

远端传输配置使用：

- URL：`https://web.synaplan.com/mcp`
- 鉴权头：`X-API-Key: env:SYNAPLAN_API_KEY`

如使用自建 Synaplan 实例，可在部署时把 `gateway.yaml` 中四处 URL 改为实际实例的 MCP 端点，环境变量名可保持不变。

## 凭据要求

- 需要在运行网关的环境中设置 `SYNAPLAN_API_KEY`，值为用户在 Synaplan 中创建的 API Key（材料说明位于 `https://web.synaplan.com` 的 Settings → API Keys）。
- 这是需要登录账号后创建的凭据，没有匿名可用的公开示例。
- 未设置、无效或过期的 Key 会导致上游返回鉴权错误，本适配器会抛出带 `OBJECT_AUTH_REQUIRED` 的错误，不会把错误信息包装成对象。
- 文档中不包含任何实际凭据。

## 未实测说明

- 本次交付环境没有可用的 Synaplan API Key，未对 `https://web.synaplan.com/mcp` 执行真实网络调用。
- 提供的材料给出了远程 URL、鉴权头、对象名称（`chat`、`document`、`workspace`）和能力描述，但未包含完整的 MCP `tools/list` Schema。上述上游工具名（`search_documents`、`get_document`、`get_chat`、`get_workspace`）及 `id` / `query` / `limit` 入参是依据材料中的对象与检索能力做的接口映射；部署前应使用真实 Key 核对一次工具名和参数名，如有差异只需调整 `gateway.yaml` 中的 `tool` 与 `index.mjs` 中对应调用参数。
- 搜索结果的字段名兼容了多种常见结构，但实际返回结构仍需以线上响应为准；若返回字段不同，需在 `resultList`、`itemId`、`itemText` 中补充映射。
- 未验证上游对 `limit` 的最大值限制；适配器本地已限制在 1–20。
