# taplio-for-linkedin-570ac9ec

Taplio for LinkedIn 的 ASG V1 只读扩展。适配器身份固定为 `taplio-for-linkedin-570ac9ec`，上游平台是 Taplio 托管的 LinkedIn MCP 服务；适配器只暴露业务原子能力，不把上游 39 个工具逐个照搬，也不绑定任何写入工具。

## 业务输入与输出

### 1. 搜索

- 搜索运行时身份：`group = gateway.search`，`name = taplio-for-linkedin-570ac9ec`，`id = gateway.search:taplio-for-linkedin-570ac9ec`。
- 输入：`query`（必填的自由文本查询词）；`options.recallLimit`（可选，默认 10，范围 1 到 100）；`options.signal` 仅在发起上游调用前检查是否已取消。
- 上游调用：`search_inspiration({ query, limit })`。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每个 `ref` 是 `taplio-for-linkedin-570ac9ec@post=<Taplio id 或 LinkedIn urn>`，可由 `resolve` 冷启动读取。
- 只从上游返回的每条结果中读取 `post_urn`、`urn`、`linkedin_urn` 或 `id`。缺少这些标识的行不生成引用；如果上游返回了非空结果行但没有任何一行可寻址，则搜索返回失败，不伪造候选。
- 上游未指定返回数组键名时，适配器兼容 `posts`、`results`、`items` 以及 `data`、`result`、`response` 包装，并兼容结构化内容和 JSON 文本内容。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。这包括上游工具错误、响应格式无法识别、查询词为空和调用前已取消。

### 2. 帖子对象 `post`

- 地址：`taplio-for-linkedin-570ac9ec@post=<id-or-urn>`。
- 输入：地址中的 Taplio 帖子 id 或 LinkedIn urn；不要求先搜索。
- 上游调用：`get_post({ id })`。
- 输出：`{ type: 'post', data, links? }`，`data` 是上游帖子对象，优先取响应中的 `post`、`item` 或 `data` 包装，并校验至少存在一个帖子识别字段。
- 当对象含 `urn:li:` 前缀的 `post_urn`、`urn` 或 `linkedin_urn` 时，`links.reaction` 指向该帖的点赞状态对象；不预取点赞状态。

### 3. 评论对象 `comment`

- 地址：`taplio-for-linkedin-570ac9ec@comment=<comment_urn>`。
- 输入：地址中的 `comment_urn`；不要求先列出评论。
- 上游调用：`get_comment({ comment_urn })`。
- 输出：`{ type: 'comment', data, links? }`，`data` 是上游评论对象，优先取 `comment`、`item` 或 `data` 包装，并校验评论识别字段。
- 若响应含 `post_urn`、`postUrn`、`parent_post_urn`、`post_id` 或 `postId`，`links.post` 指向所属帖子；若评论自身有 `urn:li:` 标识，`links.reaction` 指向该评论的点赞状态对象。均为按需链接，不预取。

### 4. 点赞状态对象 `reaction`

- 地址：`taplio-for-linkedin-570ac9ec@reaction=post=<post_urn>` 或 `taplio-for-linkedin-570ac9ec@reaction=comment=<comment_urn>`。
- 业务含义：当前账号对目标帖子或评论最近一次排队点赞的状态，不是帖子收到的全部互动汇总。
- 上游调用：`get_post_like({ post_urn })` 或 `get_post_like({ comment_urn })`。
- 输出：`{ type: 'reaction', data, links }`，`data` 取自 `like`、`reaction`、`item` 或顶层对象，并校验点赞状态识别字段；`links.post` 或 `links.comment` 指回目标对象。

### 5. 分页集合 `collection`

- 地址：`taplio-for-linkedin-570ac9ec@collection=posts` 或 `taplio-for-linkedin-570ac9ec@collection=comments`。
- `posts` 支持查询参数：`status`（`scheduled`、`sending`、`sent`）、`from`、`to`、`limit`（1 到 100）、`cursor`、`_back`。对应上游 `list_posts`，透传 `status`、`from`、`to`、`limit`、`cursor`。
- `comments` 支持查询参数：`limit`、`cursor`、`_back`。对应上游 `list_comments`，地址无参数时上游调用参数为空对象 `{}`。
- `_back` 是适配器内部的分页历史栈，用于在无上游 `prev_cursor` 时生成 `links.prev`；调用上游时不发送该参数。
- 输出：`{ type: 'collection', data: { items: [{ ref, text }] }, links? }`。`posts` 页的条目引用 `post=...`，`comments` 页的条目引用 `comment=...`。
- `links.next` 来自响应的 `next_cursor`、`nextCursor` 或 `next`，也兼容 `pagination`、`page_info`、`paging`、`meta` 包装；`links.prev` 优先由 `_back` 栈恢复，其次读取 `prev_cursor`、`previous_cursor`、`prevCursor`、`previousCursor`。不预取下一页或上一页。
- 列表响应不是 JSON 数组、或列表项缺少可寻址标识时抛 `UPSTREAM_RESPONSE_INVALID`，不把缺少标识的行伪装成可解析引用。

## 上游工具与中间转换

| 私有网关键 | 上游只读工具 | 使用位置 | 参数转换 |
| --- | --- | --- | --- |
| `taplio_search_inspiration` | `search_inspiration` | 搜索运行时 | `query` 去首尾空白；`limit` 由 `recallLimit` 计算 |
| `taplio_get_post` | `get_post` | `post=...` | 地址中的 id/urn 直接作为 `id` |
| `taplio_list_posts` | `list_posts` | `collection=posts` | 集合查询参数解析为 `status/from/to/limit/cursor` |
| `taplio_get_comment` | `get_comment` | `comment=...` | 地址中的评论标识直接作为 `comment_urn` |
| `taplio_list_comments` | `list_comments` | `collection=comments` | 可选 `limit/cursor` 透传，默认 `{}` |
| `taplio_get_post_like` | `get_post_like` | `reaction=post=...`、`reaction=comment=...` | 分别转换为 `post_urn` 或 `comment_urn` |

统一转换包括：读取 MCP 结果的 `structuredContent`，否则解析文本内容中的 JSON；`isError` 结果抛出错误而不是对象；错误按关键字映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_FORBIDDEN`、`UPSTREAM_RATE_LIMITED` 或 `UPSTREAM_ERROR`；对象响应优先去除单层包装；集合条目由上游记录生成 `{ ref, text }`，`text` 是本地生成的单行摘要。所有调用只读，不调用 `create_*`、`update_*`、`delete_*`、`publish_*`、`schedule_*`、`commit_*`、`like_post`、`send_connection_request` 等写工具。

## 地址示例

以下示例展示地址格式；数字和 URN 片段是格式占位，实际读取取决于该 Taplio 账号中存在的对象，或先通过集合地址取得实际 ID。

- 帖子：`taplio-for-linkedin-570ac9ec@post=urn:li:activity:123`
- 评论：`taplio-for-linkedin-570ac9ec@comment=urn:li:comment:123`
- 帖子点赞状态：`taplio-for-linkedin-570ac9ec@reaction=post=urn:li:activity:123`
- 评论点赞状态：`taplio-for-linkedin-570ac9ec@reaction=comment=urn:li:comment:123`
- 帖子集合：`taplio-for-linkedin-570ac9ec@collection=posts`
- 已发送帖子集合：`taplio-for-linkedin-570ac9ec@collection=posts?status=sent&limit=25`
- 评论集合：`taplio-for-linkedin-570ac9ec@collection=comments`

标识中不允许空白或控制字符。集合地址中的查询参数由 `URLSearchParams` 编码，`cursor` 和 `_back` 由适配器生成，调用者不需要自行拼装 `_back`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录；把 `gateway.yaml` 中的 `search.sources` 条目合并到网关的 `search.sources`，把 `extensions.taplio-for-linkedin-570ac9ec` 下的 `mcp_sources` 列表合并到网关的 `extensions` 同名键。
2. 网关需要能连通 `https://mcp.taplio.com/`，并使用 Streamable HTTP 传输。适配器本身不启动本地进程、不依赖 npm 包、不引入第三方库。
3. 上游是托管远程服务，所有工具都作用于已认证的 Taplio 账号及其连接的 LinkedIn 账号。适配器不存储、不读取也不写出任何凭据，没有 API Key 或静态 Token 环境变量。
4. 上游认证方式是 OAuth 2.0 浏览器授权。网关必须能够承载或复用已完成授权的 OAuth MCP 会话；如果部署环境只支持静态请求头而无法完成 OAuth 授权，则无法按上游文档认证，适配器不会伪造或硬编码凭据。收到 401、会话过期、OAuth 或“未连接”类错误时，对象读取抛出 `OBJECT_AUTH_REQUIRED`。
5. 账号条件：需要 Taplio 账号并连接 LinkedIn。评论相关读取和目标点赞状态读取涉及 Engage 能力，上游文档标注需要 Growth 或更高方案；未授权、方案不足或免费额度用尽时，上游错误会映射为 `OBJECT_FORBIDDEN` 或保留上游错误消息。
6. 只读范围：不绑定草稿、发布、排期、媒体、线索、连接请求等写入或非本任务对象工具。跨对象组合、筛选、统计和导出由 Agent 在取得对象或集合页后完成。
7. 上游限制：全账号约每小时 600 次调用；`search_inspiration` 每页计入每日搜索额度（无方案和 Starter 为 50、Growth 为 150、Pro 为 300，按上游文档）；帖子和评论列表通常默认 25、最多 100；分析类范围与线索额度不由此适配器使用。

## 未实测情况与已知边界

- 本环境没有 Taplio 账号和 OAuth 授权，未进行真实联网调用，也没有无凭据可成功的公开示例；所有工具都要求认证账号。
- 上游仓库只提供了说明文档和部分参数表，没有附完整的 `tools/list` 输入/输出 Schema。实现依据文档中的工具名、参数名、URL 和状态模型编写，并对返回包装和字段名做了有限兼容。
- 尚未实测确认的具体点包括：`search_inspiration` 返回的候选标识字段、`list_posts` 与 `list_comments` 的实际数组键名和游标字段、`get_post` 与 `get_comment` 的包装层、`get_post_like` 的目标参数名、`list_comments` 是否接受 `limit` 或 `cursor`、以及 `search_inspiration` 返回的创作者帖子是否能被 `get_post` 按 urn 读取。默认地址 `collection=comments` 只发送空参数，风险最低。
- `reaction` 只表达上游 `get_post_like` 的“最近一次排队点赞状态”，不表示收到的全部点赞或评论回复。若该上游工具的实际目标字段不是 `post_urn`/`comment_urn`，对应地址会失败并暴露上游错误，不会被当作有效对象。
- `search_inspiration` 使用上游默认筛选条件（例如默认最低点赞、最低字符数和最近 30 天），因此搜索结果不是全量帖子。适配器只传入 `query` 和 `limit`，不擅自扩大时间范围或取消质量门槛。
- `ctx.mcp.call` 按契约只传工具名和参数，未向上游传递取消信号；`signal` 只在发起调用前检查。上游调用开始后的取消由网关或 MCP 客户端处理。
- 示例中的 `urn:li:activity:123`、`urn:li:comment:123` 是格式占位，不保证在某个真实账号中存在；真实读取请使用集合返回的引用或搜索返回的引用。集合地址 `collection=posts` 与 `collection=comments` 在认证完成后可直接读取对应类型的一页数据。
- 所有函数保持单一职责，未使用规则抑制；未引入第三方依赖，未复制上游实现。
