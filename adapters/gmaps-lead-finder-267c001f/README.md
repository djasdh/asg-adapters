# GMaps Lead Finder 单源适配器（gmaps-lead-finder-267c001f）

## 身份与范围

- 适配器 ID：`gmaps-lead-finder-267c001f`。
- 上游平台与数据域：Google Maps；上游服务为 GMaps Lead Finder 的托管 Remote MCP，地址 `https://gmapsleadfinder.com/mcp`，传输方式 Streamable HTTP，版本 `1.0.1`。
- 平台身份与适配器身份分离：`gmaps-lead-finder-267c001f` 是本扩展包的 adapterId，不是上游 MCP 的服务名，也不是某个原生工具名。
- 对外只提供业务原子能力：
  1. 一个搜索入口 `gateway.search:gmaps-lead-finder-267c001f`：一次关键词搜索返回多个可继续读取的候选。
  2. 三类对象读取：`map`（Google Maps 商家线索记录）、`review`（某一地点的评论记录分页集合）、`image`（某一地点的照片记录分页集合）。
- 不把上游工具逐个暴露为业务能力；不提供本地筛选、跨对象组合、分析或导出；不在一次读取中顺便预取后续页或其他对象。

## 业务输入、输出

### 搜索入口

- 引擎身份：`group` 为 `gateway.search`，`name` 为 `gmaps-lead-finder-267c001f`，`id` 为 `gateway.search:gmaps-lead-finder-267c001f`，manifest 的 `search_engines[].id` 与导出的 `engine.id` 相同。
- 业务输入：
  - `query`：字符串，必须是恰好一个 Google Maps 搜索关键词，例如 `dentists in Austin TX`。城市加类别通常效果更好。
  - `options.recallLimit`：候选数量，默认 10，范围 1–500。
  - `options.signal`：取消信号。
- 业务输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
  - `ref` 是完整对象地址，形如 `gmaps-lead-finder-267c001f@map=job:<jobId>/<从0开始的索引>`，可直接交给对象读取，不依赖本次搜索会话。
  - `text` 是该商家结果行的单行文本摘要，实际内容来自上游结果行，不伪造字段。
- 一次搜索只读取该线索任务结果的第一页，不自动读取 `nextCursor` 后续页。

### `map` 对象：Google Maps 商家线索记录

- 地址形式：
  - `gmaps-lead-finder-267c001f@map=keyword:<URL编码的关键词>/<从0开始的索引>`：冷启动发起一次单关键词线索任务，等待结束后定位该任务的指定结果行。
  - `gmaps-lead-finder-267c001f@map=job:<UUID>/<从0开始的索引>`：读取某个既有线索任务中的指定结果行，通常来自搜索结果或已知任务 ID。
- 输入中的索引是结果行的零基索引；关键词需要 URL 编码，例如空格编码为 `%20`。
- 输出 `data`：
  - `jobId`：上游任务 UUID。
  - `index`：结果行索引。
  - `fields`：上游返回的结果行对象，键是导出列名，如 `Name`、`Phone`、`Website`、`Emails`；精确列集合由用户的上游导出偏好决定。
- 若任务结果中没有该索引，抛出带 `code: "OBJECT_NOT_FOUND"` 的错误。
- 该对象不提供 `links`：线索结果列可配置，文档没有给出每条结果必然包含且可用于评论/照片任务的稳定地点标识，因此不生成可能不可解析的关联引用。

### `review` 对象：地点评论分页集合

- 地址形式：
  - `gmaps-lead-finder-267c001f@review=place:<URL编码的地点URL、分享短链或 business_id>`：冷启动发起一次单地点评论任务，等待结束后返回第一页评论。
  - `gmaps-lead-finder-267c001f@review=job:<UUID>[?cursor=<游标>]`：读取既有评论任务的一页，主要供 `links.next`、`links.prev` 使用。
- `place` 形式使用上游文档允许的评论地点输入：Google Maps 地点 URL、分享短链（`maps.app.goo.gl` 或 `goo.gl/maps/...`）或 `business_id`。不把 Place ID 当作评论任务的输入，因为文档只在照片任务中明确接受 Place ID。
- 每页固定请求 `limit=25`。评论结果行没有独立地址，内嵌在 `data.items` 中。
- 输出 `data`：
  - `jobId`、`place`（仅 `place` 形式）、`cursor`、`nextCursor`、`columns`、`count`、`total`、`items`。
- `links.next` 和 `links.prev` 是完整地址，可直接再次调用对象读取；`nextCursor` 为空时没有 `next`。只有当当前游标是数字偏移量且大于 0 时才给出 `prev`，避免生成无法解析的上一页地址。

### `image` 对象：地点照片分页集合

- 地址形式：
  - `gmaps-lead-finder-267c001f@image=place:<URL编码的地点URL、分享短链、business_id 或 Place ID>`：冷启动发起一次单地点照片任务，等待结束后返回第一页照片。
  - `gmaps-lead-finder-267c001f@image=job:<UUID>[?cursor=<游标>]`：读取既有照片任务的一页。
- `place` 形式接受上游照片文档列出的地点输入：Google Maps 地点 URL、分享短链、`business_id` 或 Place ID（`ChIJ...`）。
- 每页固定请求 `limit=25`。照片结果行内嵌在 `data.items` 中。
- 输出字段、`links.next`、`links.prev` 规则与 `review` 相同。

### 对象读取错误码

- `OBJECT_INVALID_REF`：地址前缀、编码、索引或 UUID 格式不合法。
- `OBJECT_NOT_FOUND`：上游返回 404、任务不存在，或 `map` 索引超出结果行数量。
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、401 或 API key 相关错误。
- `OBJECT_UPSTREAM_ERROR`：任务失败、等待超时、返回格式异常、额度或计划限制、409 任务冲突及其他上游错误。
- `OBJECT_ABORTED`：调用方取消。

## 上游工具与必要的中间转换

所有上游访问只通过 `ctx.mcp.call`，不直接使用 `fetch`、SDK 或 HTTP API。私有绑定只用于完成同一项业务读取。

| 业务能力 | 上游 MCP 工具序列 | 中间转换 |
|---|---|---|
| 搜索 / `map=keyword:...` 初始读取 | `gmaps_create_job` → 轮询 `gmaps_get_job` → `gmaps_get_results` | 业务关键词直接作为 `keyword` 传给创建任务工具；取回 `jobId`；轮询到 `completed`、`partial` 或 `failed`；再读取结果页。`partial` 按可读结果处理，`failed` 抛错。 |
| `map=job:<UUID>/<索引>` | 轮询 `gmaps_get_job` → 必要时多次 `gmaps_get_results` | 校验 UUID 和索引；按页读取直到覆盖目标索引；最多每页请求 500 行，不预取目标行之后的额外页。 |
| `review=place:...` | `gmaps_create_reviews_job` → 轮询 `gmaps_get_reviews_job` → `gmaps_get_reviews_results` | 地点只做 URL 解码后传给 `place`；取回 `jobId`；读取第一页并生成 `job` 形式的后续页链接。 |
| `review=job:<UUID>[?cursor=...]` | 轮询 `gmaps_get_reviews_job` → `gmaps_get_reviews_results` | 只读取指定游标的一页；`nextCursor` 转为下一页链接。 |
| `image=place:...` | `gmaps_create_photos_job` → 轮询 `gmaps_get_photos_job` → `gmaps_get_photos_results` | 与评论相同，工具换成照片任务工具；地点允许 Place ID。 |
| `image=job:<UUID>[?cursor=...]` | 轮询 `gmaps_get_photos_job` → `gmaps_get_photos_results` | 只读取指定游标的一页。 |

其他转换细节：

- 工具参数名使用上游 OpenAPI/SDK 文档中的 camelCase：创建任务为 `{ keyword }` 或 `{ place }`，任务状态为 `{ jobId }`，结果页为 `{ jobId, limit, cursor }`。
- 初始结果游标使用文档与各 SDK 一致的 `"0"`；`limit` 范围为 1–500。
- 轮询间隔 2 秒，单次业务调用等待任务的上限为 600 秒（与上游 SDK 默认 `TimeoutMs` 一致）。
- MCP 工具返回值优先读取 `structuredContent`；没有时读取 `content` 中的文本并解析 JSON。`isError` 为真时按上游错误处理，不把错误文本当作对象数据。
- 不绑定也不暴露 `gmaps_me`：它是账户额度信息，不是本次要提供的业务对象。是否可调用以创建任务和读取结果时的上游错误为准。
- 不调用或模拟上游 SDK 中的 `scrape` 一站式封装；轮询和分页由适配器按上述步骤完成。

## 部署与凭据要求

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放到网关扩展目录，按网关要求加载。`gateway.yaml` 中 `extensions` 的键严格为 `gmaps-lead-finder-267c001f`，与 manifest 的 `id` 相同。
- 上游 `https://gmapsleadfinder.com/mcp` 要求 `Authorization` 请求头，格式为 `Bearer gmf_...`。`gateway.yaml` 只写占位符 `env:GMAPS_LEAD_FINDER_AUTHORIZATION`；部署环境必须设置同名环境变量，值必须是完整的请求头值，包含 `Bearer ` 前缀，例如 `Bearer gmf_<你的密钥>`。
- 密钥获取：在 `https://gmapsleadfinder.com/account#api-key` 创建。仓库文档说明密钥形如 `gmf_` 加十六进制串。
- 凭据与计划条件：
  - 必须已登录并有 API key，不支持匿名访问。
  - Agent API / MCP 需要 Growth 或更高计划；Starter 或仅永久额度包不能使用 Agent API。
  - 需要可用额度。文档说明 1 credit = 1 个地点结果行，enrich 包含在内；搜索、`map=keyword`、`review=place`、`image=place` 都会创建真实抓取任务，可能消耗额度，即使适配器只返回第一页。
  - 同一用户同一时间只允许一个运行中的任务，Web 界面、HTTP API 和 MCP 共享此锁；并发创建会返回 409。适配器把该错误作为失败返回，不自动排队重试。
  - 每个线索任务只接受一个关键词；每个评论或照片任务只接受一个地点。批量关键词或地点应由 Agent 顺序调用，不能并发创建。
- 凭据只放在环境变量或密钥管理系统中，不写入 manifest、源码、YAML 或 README。

## 示例

- 搜索：查询 `dentists in Austin TX`。
- `map`：`gmaps-lead-finder-267c001f@map=keyword:dentists%20in%20Austin%20TX/0`。
- `review`：`gmaps-lead-finder-267c001f@review=place:https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FGoogleplex`。
- `image`：`gmaps-lead-finder-267c001f@image=place:https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FGoogleplex`。

以上 `review`、`image` 示例使用真实格式的 Google Maps 地点 URL；`map` 示例使用真实格式的关键词加索引。是否能成功返回结果取决于有效 API key、Growth+ 计划、剩余额度以及上游当时是否能解析该地点 URL。

## 未实测情况与已知限制

- 本次未使用任何真实凭据，也没有实际调用 `https://gmapsleadfinder.com/mcp`。搜索、三类对象、翻页、错误码和示例地址均未经过在线实测。
- 证据给出了 MCP 工具名，但没有给出每个工具的完整入参 JSON Schema；适配器依据仓库 README、`AGENTS.md`、`llms.txt`、OpenAPI 快照和各语言 SDK 推断参数为 `keyword`、`place`、`jobId`、`limit`、`cursor`。如果实际 MCP 工具使用不同的参数名或包装结构，需要在拿到真实工具 Schema 后调整。
- MCP 返回结构按 `structuredContent` 或 `content[].text` 中的 JSON 解析；若上游对成功结果使用非 JSON 文本或额外包装，当前解析会报格式错误。
- `map` 的索引定位依赖结果顺序在任务完成后保持稳定；分页按上游 `nextCursor` 推进，未假定除数字偏移量之外的游标含义。非数字游标不生成 `prev`。
- `review`、`image` 的 `prev` 仅在当前游标为数字且大于 0 时按固定页大小推算；若上游游标不是简单偏移量，该链接可能不适用，此时应只使用上游返回的 `nextCursor` 生成的 `next`。
- 没有从 `map` 结果自动提取评论或照片链接：结果列可配置，证据没有保证存在稳定地点标识列，避免生成不可解析的引用。
- 适配器不提供上游 `gmaps_me` 对应的额度对象，也不直接从 OpenAPI 的 HTTP API 读取；所有调用都经过 `ctx.mcp.call`。
- 搜索结果只返回第一页候选，后续候选页当前没有暴露为搜索翻页能力；如需完整结果集，应在上游任务结果页用 `gmaps_get_results` 另行读取，或扩展本适配器的集合对象。
