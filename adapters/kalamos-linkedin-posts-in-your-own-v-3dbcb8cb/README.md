# Kalamos LinkedIn 帖子与评论适配器

适配器 ID：`kalamos-linkedin-posts-in-your-own-v-3dbcb8cb`

上游是 Kalamos 托管的 LinkedIn MCP 服务 `https://mcp.kalamos.so`。本适配器只提供两类业务原子能力：按关键词搜索 LinkedIn 帖子候选；按 LinkedIn 链接读取一条帖子或一条评论。写入、发布、排程、删除、草稿管理、语音画像、故事库、计划与审核均未暴露。

## 业务输入与输出

### 搜索：`gateway.search:kalamos-linkedin-posts`

- 输入：`query`，必填，非空搜索词。可选 `options.recallLimit` 控制最多返回条数，默认 10。`options.signal` 只在调用前后用于取消检查。
- 输出：`{ok:true, latencyMs, results:[{ref, text}]}` 或 `{ok:false, latencyMs, error:{kind:'api', message}}`。
- 每个 `results[i].ref` 都是可再次解析的 `post` 地址。`text` 为单行文本，包含作者、摘要和原始 LinkedIn 链接；没有可用 LinkedIn 链接的条目会被丢弃，避免生成不可解析的引用。
- 搜索只返回候选和截断摘要，不预取帖子全文，也不读取评论。

### 读取帖子：`post`

- 地址：`kalamos-linkedin-posts-in-your-own-v-3dbcb8cb@post=url=<encodeURIComponent(LinkedIn 帖子链接)>`。
- 输入就是 LinkedIn 帖子链接，调用者不需要先搜索或取得内部 ID。
- 实现只接受 `https` 的 `linkedin.com` 或 `lnkd.in` 链接。链接先解码、校验并规范化，再调用上游 `fetch_post`。
- 输出：`{type:'post', data}`，`data` 为上游 `fetch_post` 返回的对象，原样传递。按上游技能文档，它应包含帖子全文及图片信息；具体字段以上游实际响应为准，本适配器不臆造字段。

### 读取评论：`comment`

- 地址：`kalamos-linkedin-posts-in-your-own-v-3dbcb8cb@comment=url=<encodeURIComponent(LinkedIn 评论链接)>`。
- 输入就是 LinkedIn 评论链接，调用者不需要先调用上游列表或取得内部 `comment_id`。
- 实现解码并校验链接后调用上游 `fetch_post_comments`。
- 输出：`{type:'comment', data}`，`data` 为上游 `fetch_post_comments` 返回的对象，原样传递。按上游技能文档，该工具用评论链接读取该评论所在讨论；它可能同时带有同一讨论中的其他评论，本适配器不做截断、过滤或拼接。

### 错误

- 地址格式错误：抛出 `OBJECT_INVALID_REF`。
- 上游错误文本匹配登录、授权、令牌、scope、计划或 401/403 等提示：抛出 `OBJECT_AUTH_REQUIRED`。
- 上游返回空响应、无法解析的 JSON、非对象帖子/评论：抛出 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_NOT_FOUND`。
- 搜索运行时不向外抛错，统一返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

## 上游工具与必要的中间转换

| 业务能力 | 私有绑定 | 上游工具 | 参数与转换 |
| --- | --- | --- | --- |
| 搜索候选 | `kalamos_linkedin_search_posts` | `search_posts` | 只传 `query`。从 `structuredContent` 或首个文本内容解析 JSON，兼容顶层数组以及 `posts`、`results`、`items`、`data` 数组。从条目中提取 `url`、`post_url`、`linkedin_url`、`permalink`、`link` 或 `last_post.url`，校验为 LinkedIn HTTPS 链接后编码为 `post` 引用。作者取 `author_name`、`post_author`、`author` 或 `author.name`；正文取 `text`、`content`、`snippet`、`excerpt`、`summary`、`title`。所有空白折叠为单行。 |
| 读取帖子 | `kalamos_linkedin_fetch_post` | `fetch_post` | 从 `post=url:` 后解码并校验 LinkedIn HTTPS 链接，以 `{url}` 调用。 |
| 读取评论 | `kalamos_linkedin_fetch_post_comments` | `fetch_post_comments` | 从 `comment=url:` 后解码并校验 LinkedIn HTTPS 链接，以 `{url}` 调用。 |

所有上游访问都只通过 `ctx.mcp.call`，没有写操作，没有预取关联对象，没有把上游工具逐个包装成业务能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入适配器目录，并让网关加载该目录。
2. `gateway.yaml` 片段包含三个私有 `mcp` 源，均指向 `https://mcp.kalamos.so`，`adapter_only: true`，超时 30 秒；扩展键与适配器 ID 完全一致。
3. 网关进程环境提供 `KALAMOS_AUTHORIZATION`。它的值是完整的 HTTP `Authorization` 请求头值，形如 `Bearer <Kalamos OAuth 访问令牌>`；不要把令牌写进 YAML、源码或仓库。
4. 重启或重载网关，使环境变量和扩展配置生效。

## 凭据要求

- Kalamos 服务需要 Kalamos 账号，并通过浏览器完成 OAuth 登录；没有公开的匿名 API 密钥。上游文档明确说无需管理 API key，而是“添加地址并登录”。
- 网关的远端源只能通过请求头携带静态值，因此这里使用环境变量 `KALAMOS_AUTHORIZATION` 注入 OAuth 访问令牌。令牌过期后必须由外部流程刷新并更新环境变量，或由部署平台提供等效的 OAuth 注入机制；本适配器不实现 OAuth 登录、刷新或令牌存储。
- 上游文档提示部分能力受 scope 或套餐限制，草稿读取等能力可能不需要付费计划，但搜索、读取他人帖子、发布相关能力可能需要相应权限或计划。具体以 Kalamos 返回为准。
- 未提供任何实际凭据。

## 未实测情况与边界

- 本次交付没有访问网络，没有 Kalamos 账号或访问令牌，因此 `search_posts`、`fetch_post`、`fetch_post_comments` 的真实响应、字段名、错误文本和权限行为均未实测。
- 清单中的示例地址只演示编码和格式，使用占位帖子/评论标识，不代表真实存在的帖子或评论；实际使用时必须换成用户提供的真实 LinkedIn 链接，并配置有效授权。
- 搜索参数名按上游技能文档描述的“按关键词搜索”实现为 `query`；未传 `author_keywords`、`date_posted` 等可选筛选，避免假设未在材料中给出完整 Schema 的参数行为。
- `fetch_post_comments` 的返回结构未在材料中展开，因此评论读取原样返回上游对象；如果上游返回的是整个讨论而非单个评论节点，调用者需按实际字段区分目标评论与上下文。
- 未实现 `audio` 与 `reaction`：材料没有给出可读的音频或回应对象工具及定位方式。未实现基于 `list_posts`/`get_post` 的个人草稿集合：材料只说明这些工具的用途，未固定 `get_post` 的入参和草稿的冷启动地址；材料还说明列表可能没有 `linkedin_url`，因此不能保证每条记录都能生成可解析引用。
- 未实现发布、排程、评论发送、回复发送、删除、审核、计划、语音画像、故事库、技能加载等写入或非对象能力。
