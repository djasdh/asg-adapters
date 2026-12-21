# saypage-9cab18be

Saypage 的 ASG 单源只读适配器。业务身份是 `saypage-9cab18be`，平台名称是 `Saypage`；只通过 `ctx.mcp.call` 调用网关中声明的私有只读 MCP 源，不写入、不发布、不回复、不隐藏或删除任何 Instagram 内容。

## 业务对象

| 类型 | 读取的 ref | 业务含义 |
|---|---|---|
| `profile` | `saypage-9cab18be@profile=me` | 当前已连接 Saypage 账号及其 Instagram 专业账户资料、套餐和权限 |
| `collection` | `saypage-9cab18be@collection=posts[&cursor=<cursor>]` | 账号帖子分页集合，`data.items` 是指向 `post` 的引用记录 |
| `post` | `saypage-9cab18be@post=latest` 或 `saypage-9cab18be@post=<provider_media_id>` | 指定帖子，或明确选择最新非 Story 帖子 |
| `comment` | `saypage-9cab18be@comment=post:latest[&cursor=<cursor>]` 或 `saypage-9cab18be@comment=post:<provider_media_id>[&cursor=<cursor>]` | 某条帖子下的评论页，评论与回复内嵌在 `data.comments` 中 |

每个 `examples` 都可在完成 Saypage 授权并连接有效的 Instagram 专业账户后直接解析；`latest` 是调用者明确写出的选择参数，不是静默取首项。需要固定对象时应使用 `collection=posts` 返回的 `provider_media_id` 构造 `post=` 或 `comment=post:` 地址。

## 业务输入

### `profile=me`

- 不接受其他参数。
- 调用上游 `get_account`。
- 返回账号对象作为 `data`；顶层 `links.posts` 指向 `collection=posts`。

### `collection=posts[&cursor=<cursor>]`

- `cursor` 为可选分页游标，来自上一页顶层 `links.next`。
- 调用上游 `list_instagram_posts`，固定 `limit: 20`，有游标时传 `cursor`。
- 将上游 `posts` 数组转换为 `data.items`：每条为 `{ref:"saypage-9cab18be@post=<provider_media_id>", text:"类型 · 时间 · 标题片段"}`。
- 上游响应存在 `next_cursor` 时生成 `links.next`；不预取下一页。

### `post=latest` 或 `post=<provider_media_id>`

- `latest`：先调用 `list_instagram_posts(limit: 10)`，在返回的新帖中明确选择最新一条非 Story 帖子；若全部为 Story，则取返回列表中的第一条。
- `provider_media_id`：直接使用调用者给出的标识。
- 两者最终都调用 `get_instagram_post({provider_media_id})` 读取完整帖子。
- 返回 `data` 为帖子对象；顶层 `links.comments` 指向该帖的 `comment=post:<provider_media_id>`。不预取评论。

### `comment=post:<latest|provider_media_id>[&cursor=<cursor>]`

- `latest` 的解析规则与 `post=latest` 相同，解析后固定为该帖的真实 `provider_media_id`。
- `cursor` 为可选分页游标，来自上一页 `links.next`。
- 调用上游 `list_instagram_comments({provider_media_id, cursor?})`。
- 返回 `type: "comment"`，`data` 为 `{provider_media_id, comments}`；`comments` 保留上游评论、回复及 `answered`、`by_you` 等原始字段。
- 顶层 `links.post` 指向所属帖子；上游存在 `next_cursor` 时生成 `links.next`，并把当前页解析出的真实帖子 ID 写入下一页地址，避免 `latest` 在翻页期间漂移。
- 评论没有独立读取工具，因此不生成单条评论引用，评论行内嵌在专用 `comment` 对象的 `data` 中。

## 输出约定

- 成功时返回 `{type, data, links?}`，`data` 来自上游真实响应并做必要结构校验。
- 集合类型 `collection` 的 `data.items` 只放可解析引用记录，不伪造引用。
- 关联对象与后续页只通过 `links` 暴露，不提前读取。
- 失败时抛出带 `code` 的错误：`OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`UPSTREAM_ERROR`。上游错误文本包含未授权、未登录、OAuth 或未连接 Instagram 等含义时归类为 `OBJECT_AUTH_REQUIRED`；找不到帖子或对象时归类为 `OBJECT_NOT_FOUND`；其余上游失败为 `UPSTREAM_ERROR`。

## 上游工具与中间转换

| 适配器业务读取 | 上游只读工具 | 必要中间转换 |
|---|---|---|
| `profile=me` | `get_account` | 解析 MCP 响应；取 `account` 包装或顶层账号对象；补 `links.posts` |
| `collection=posts` | `list_instagram_posts` | 校验 `posts` 数组；把每条帖子的 `provider_media_id` 转成 `post` 引用；把 `next_cursor` 转成 `links.next` |
| `post=latest` | `list_instagram_posts` + `get_instagram_post` | 明确选择最新非 Story 帖子，再用其 `provider_media_id` 读取完整帖子 |
| `post=<provider_media_id>` | `get_instagram_post` | 直接按帖子标识读取；校验对象；补 `links.comments` |
| `comment=post:...` | `list_instagram_comments` | 解析 `latest` 为真实帖子标识；把 `cursor` 传给上游；校验 `comments` 数组；把 `next_cursor` 转成绑定真实帖子 ID 的 `links.next` |

MCP 返回优先读取 `structuredContent`，否则解析 `content` 中第一个文本分片的 JSON；`isError` 结果按错误处理，不把错误文本当作对象数据。

## 未提供的能力

- 未声明 `chat` 对象：Saypage 文档明确说明其不能读取 Instagram DM 收件箱，自动化投递活动也不是聊天对象，因此不伪装成聊天能力。
- 未提供搜索能力：上游证据中没有搜索工具，只有当前账号的列举和读取工具；适配器不把列举包装成全文搜索。
- 未暴露任何写操作，例如创建或发布页面、创建自动化、回复评论、隐藏或删除评论、发布帖子、发送私信。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 中的扩展片段部署到 ASG 0.6.2 网关。扩展键必须保持为 `saypage-9cab18be`，不能改写为其他形式。
2. 上游固定为远端 Streamable HTTP：`https://api.saypage.ai/mcp`。`gateway.yaml` 为四个私有工具分别建立独立只读实例，并全部列入 `extensions.saypage-9cab18be.mcp_sources`。
3. Saypage 的正常连接方式是通过 Saypage 账号登录并授权、再连接 Instagram 专业账户。当前网关片段按静态 Bearer 头配置：需要由部署环境提供有效的 Saypage MCP 访问令牌，并设置为环境变量 `SAYPAGE_TOKEN`。不要把真实令牌写入任何文件、日志或仓库。
4. 如果部署网关原生支持该远端 MCP 的 OAuth 授权流程，应在网关侧配置 OAuth，而不是使用静态 `Authorization` 环境变量；本适配器不实现 OAuth，也不包含任何实际凭据。
5. 账号需要连接 Instagram 专业账户；读取评论、帖子等能力还受 Saypage 套餐与账号权限限制。缺少凭据、未连接或权限不足时，适配器返回 `OBJECT_AUTH_REQUIRED` 或在 `UPSTREAM_ERROR` 中保留上游说明。

## 未实测说明

- 当前环境没有 Saypage 账号、Instagram 专业账户或有效 MCP 凭据，因此四个读取能力均未对真实上游进行端到端实测。
- 工具名 `get_account`、`list_instagram_posts`、`get_instagram_post`、`list_instagram_comments` 来自插件仓库文档；`provider_media_id`、`limit`、`cursor`、`next_cursor`、`posts`、`comments` 等字段和参数依据同一批文档中的用法实现。
- `get_instagram_post` 的请求参数在节选文档中未给出完整 Schema，本实现按同文档中帖子相关工具的命名使用 `provider_media_id`；若真实 MCP Schema 使用其他参数名，需要按真实 Schema 调整映射后再部署。
- 未验证真实响应的分页字段是否始终为 `next_cursor`，也未验证 `list_instagram_posts` 是否接受 `limit: 20` 与 `cursor` 的组合；代码在字段缺失时会抛出 `UPSTREAM_ERROR`，不会伪造数据。
- 未验证 OAuth 换取静态令牌的具体方式，也未验证网关对远端 Streamable HTTP 的 OAuth 支持情况。
