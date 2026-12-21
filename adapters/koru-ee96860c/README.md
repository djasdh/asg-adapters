# koru-ee96860c

Koru 的 ASG 单源适配器。平台身份是 Koru 的远端 MCP 服务，适配器身份固定为 `koru-ee96860c`，两者不混用。

## 业务能力

### 1. 搜索：`gateway.search:koru-ee96860c`

- 业务输入：`query` 查询词；`options.recallLimit` 召回上限，默认 10，最大 50。
- 业务输出：`{ ok, latencyMs, results }`，成功时每条候选为 `{ ref, text }`，`text` 已压成单行，`ref` 形如 `koru-ee96860c@document=<id>`、`koru-ee96860c@note=<id>` 或 `koru-ee96860c@file=<id>`。
- 上游工具：`search`，参数 `{ query, limit }`。
- 中间转换：读取 `structuredContent`，缺失时解析首个文本 content 块的 JSON；从 `results/items/hits/documents/notes/files` 提取候选数组；按 `type/kind/object/category` 归一化为 `document/note/file`，按 `id/uuid/<type>_id/key/slug` 提取标识；无法解析或类型不支持的候选直接丢弃；标题与摘要压成单行。

### 2. 对象读取：`document`、`note`、`file`

- 业务输入：完整引用地址，例如 `koru-ee96860c@document=<id>`。
- 业务输出：`{ type, data }`，`type` 为对象类型，`data` 为上游返回的该对象内容；若上游把对象包在 `{ document: ... }`、`{ note: ... }` 或 `{ file: ... }` 中会先解包。
- 上游工具与转换：
  - `document` → `get_document`，参数 `{ id }`
  - `note` → `get_note`，参数 `{ id }`
  - `file` → `get_file`，参数 `{ id }`
- 标识来自调用者给出的引用，不需要先做搜索或获取内部 ID。读取失败时按上游错误文本映射 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_READ_FAILED`；格式不合法映射 `OBJECT_INVALID_REF`。

## 声明与边界

- `provides` 只包含 `search`，`search_engines[].id` 与导出的 `engine.id` 均为 `gateway.search:koru-ee96860c`，`engine.name` 为冒号后的精确名称 `koru-ee96860c`。
- 只提供搜索候选、单个对象读取；不把上游工具逐个暴露为业务能力，不做跨对象组合、筛选、分析或导出。
- 已知引用可直接冷启动 `resolve`，不依赖之前的搜索或会话。
- 搜索结果仅作为候选返回，不预取对象内容；关联对象与后续页如需扩展，应在拿到真实 Schema 后通过对象顶层 `links` 提供。

## 网关与部署

`gateway.yaml` 将四个原生工具分别绑定到独立实例 `koru_ee_search`、`koru_ee_document`、`koru_ee_note`、`koru_ee_file`，全部使用远端 Streamable HTTP 传输：

- 地址：`https://mcp.koru.do/mcp`
- 鉴权：`Authorization: env:KORU_MCP_TOKEN`，密钥只能通过环境变量注入，不写入仓库。
- 超时：每个工具 30000 ms。
- `extensions` 键严格为适配器 ID `koru-ee96860c`，`mcp_sources` 列出上述四个来源。

部署时设置 `KORU_MCP_TOKEN` 并加载本扩展包；上游为远端服务，需网络可达。该服务需要 Koru 账户或令牌授权，无凭据时读取会返回鉴权错误，不应假设匿名可读。

## 未实测与证据限制

- 给定材料只提供了注册表元数据（服务名 `do.koru/koru`、版本 `0.2.0`、远端 URL）以及仓库部分源码，未给出 MCP `tools/list` 返回的工具名与参数 Schema。
- 因此 `search`、`get_document`、`get_note`、`get_file` 的工具名、参数键 `{ query, limit }` / `{ id }` 及返回字段是依据对象名和常见 MCP 约定编写的待核对映射，尚未在真实服务上实测；部署前必须用上游工具清单核对并按实际 Schema 调整 `gateway.yaml` 与 `index.mjs` 中的常量及解析逻辑。
- `koru-ee96860c@...` 示例中的 UUID 只是格式占位，不是已确认存在的真实对象标识；实际可读引用需在获得正确工具清单后由搜索返回或由用户提供真实 ID。
- 鉴权方式未在证据中明确；当前按 Bearer 类令牌通过 `Authorization` 请求头传递实现，若上游实际使用 OAuth 交互式流程或其它头名称，需要按部署环境的网关能力调整。
- 未验证上游分页、集合、附件下载或对象关联字段；因此本包不提供集合对象、后续页或 `links`，避免生成不可解析引用。
