# PostForge Publisher 只读适配器

## 适配器身份

- `adapterId`：`postforge-publisher-c49bcbf0`
- 平台：PostForge Publisher MCP，远端 Streamable HTTP 端点 `https://postforge.tgoliveira11.tech/api/mcp`
- 适配器只暴露读取能力，不封装上游的文章创建、更新、复制、提交、撤回、图片上传/删除、词条创建等写工具。
- `provides` 为空：上游没有面向文章正文的关键词搜索工具，`articles_list` 只支持分页，不支持查询词，因此不注册搜索运行时，避免把分页首项伪装成搜索结果。

## 业务对象与输入

所有地址均为 `postforge-publisher-c49bcbf0@<address>`；网关调用 `resolve` 时传入 `<address>` 部分。

### 1. 文章对象 `article`

- 地址：`article=<uuid>`
- 业务输入：PostForge 文章的 UUID `postId`。该 ID 可从 `collection` 的候选引用获取，也可由调用方直接提供已知 ID。
- 上游调用：`articles_get`，参数 `{ postId }`。
- 输出：`{ type: "article", data, links }`。
  - `data` 为上游文章快照：包含 `postId`、`slug`、`title`、`version`、`state`、`requestedAt`、`scheduledAt`、`status`、`publishedAt`；当文章处于草稿且未批准时，上游还会附带 `fields` 与 `assets`。适配器不额外预取修订或图片详情。
  - `links.revisions` 指向该文章的修订分页地址，默认从 `offset=0`、`limit=10` 开始。
- 失败：非法 UUID 抛 `OBJECT_INVALID_REF`；上游返回错误或对象不匹配抛 `OBJECT_NOT_FOUND`；调用层认证失败识别为 `OBJECT_AUTH_REQUIRED`。

### 2. 文章集合 `collection`

- 地址：`articles=<offset>[:<limit>]`
- 业务输入：`offset`（0..100000）、`limit`（1..25，省略时默认 10）。不为调用者取首项，所有翻页由显式地址或 `links` 驱动。
- 上游调用：`articles_list`，参数 `{ limit, offset }`。
- 输出：`{ type: "collection", data: { items }, links }`。
  - `items` 是引用记录数组，每项形如 `{ ref, text }`，`ref` 指向 `article=<postId>`，`text` 为标题与状态摘要。
  - `links.next` 仅在本页返回数量等于 `limit` 时提供；`links.prev` 在 `offset > 0` 时提供。
- 该操作只返回当前 API 密钥所属文章，不跨密钥读取。

### 3. 文章修订页 `revisions`

- 地址：`revisions=<article-uuid>:<offset>[:<limit>]`
- 业务输入：文章 UUID、`offset`、`limit`。
- 上游调用：`articles_revisions`，参数 `{ postId, limit, offset }`。
- 输出：`{ type: "revisions", data: { postId, revisions }, links }`。
  - `revisions` 直接内嵌上游返回的修订行数组（含 `id`、`title`、`slug`、`excerpt`、`contentMarkdown`、`createdAt`）。上游没有按修订 ID 单独读取的工具，因此不为单条修订生成不可解析的独立引用。
  - `links.next` / `links.prev` 沿用相同的 `postId` 与 `limit`。

### 4. 分类/标签词条页 `taxonomy`

- 地址：`taxonomy=<category|tag>:<offset>[:<limit>][:<urlencoded-query>]`
- 业务输入：`kind`（`category` 或 `tag`）、`offset`、`limit`，可选 `query`。`query` 在地址最后一段做 URL 编码，空格或冒号不会截断地址。
- 上游调用：`articles_taxonomy`，参数 `{ kind, query, limit, offset }`。
- 输出：`{ type: "taxonomy", data: { kind, query, terms }, links }`。
  - `terms` 为上游返回的词条数组，每项含 `id`、`name`、`slug`。上游没有按词条 ID 单独读取的工具，因此词条内嵌在专用对象中。
  - `links.next` / `links.prev` 保留 `kind`、`limit` 与 `query`。

## 上游工具与中间转换

| 业务地址类型 | 网关私有 source | 上游原生工具 | 调用参数 | 转换与校验 |
| --- | --- | --- | --- | --- |
| `article=<uuid>` | `postforge_publisher_c49bcbf0_articles_get` | `articles_get` | `{ postId }` | 解析 UUID；解析文本 JSON；校验返回对象 `postId` 与请求一致；生成 `revisions` 链接 |
| `articles=<offset>[:<limit>]` | `postforge_publisher_c49bcbf0_articles_list` | `articles_list` | `{ limit, offset }` | 校验分页范围；将每行 `postId`/`title`/`state` 转为引用记录；按本页数量生成前后页链接 |
| `revisions=<uuid>:<offset>[:<limit>]` | `postforge_publisher_c49bcbf0_articles_revisions` | `articles_revisions` | `{ postId, limit, offset }` | 解析 UUID 与分页；内嵌修订行；生成前后页链接 |
| `taxonomy=<kind>:<offset>[:<limit>][:<query>]` | `postforge_publisher_c49bcbf0_articles_taxonomy` | `articles_taxonomy` | `{ kind, query, limit, offset }` | 解析类别与分页；解码查询词；内嵌词条行；生成前后页链接 |

通用转换：

- 上游 MCP 工具把结果放在 `content[0].text` 的 JSON 字符串中；适配器优先读取 `structuredContent`，否则解析文本 JSON，并拒绝非 JSON 或空响应。
- 上游 `isError: true` 会转换为带错误码的异常：文章读取与修订读取使用 `OBJECT_NOT_FOUND`，列表或词条读取失败使用 `OBJECT_UPSTREAM_ERROR`。
- `ctx.mcp.call` 抛出含未授权、forbidden、API key、Bearer、token、401 或 403 的错误时，转换为 `OBJECT_AUTH_REQUIRED`。
- 适配器不缓存、不跨对象预取，不把工具错误当作业务对象返回。

## 部署与网关

`gateway.yaml` 中四个原生工具分别绑定为独立的 `adapter_only` MCP source，全部指向同一个远端 Streamable HTTP 地址：

- `articles_list` → `postforge_publisher_c49bcbf0_articles_list`
- `articles_get` → `postforge_publisher_c49bcbf0_articles_get`
- `articles_revisions` → `postforge_publisher_c49bcbf0_articles_revisions`
- `articles_taxonomy` → `postforge_publisher_c49bcbf0_articles_taxonomy`

`extensions` 键严格为 manifest 的 `adapterId`：`postforge-publisher-c49bcbf0`，并列出上述全部 source。

## 凭据要求

- 该上游要求 Bearer API key，所有调用都必须经过认证，不存在可匿名公开读取的示例数据。
- 部署时设置环境变量 `POSTFORGE_PUBLISHER_AUTHORIZATION`，其值必须为 `Bearer ` 加空格再接 PostForge 站点管理员签发的 API key。`gateway.yaml` 只保存 `env:POSTFORGE_PUBLISHER_AUTHORIZATION` 占位符，不包含实际密钥。
- 密钥必须来自同一 PostForge 安装，且至少具有读取文章所需的文章权限；上游服务端还需开启相应的 MCP 与 API key 功能。
- 若环境变量缺失或密钥无效，读取会以认证错误失败，不会返回伪造对象。

## 未实测情况

- 本次交付仅依据提供的上游工具源码和注册表元数据进行实现，没有可用的 PostForge API key，因此未对远端端点做真实联网调用验证。
- `article` 与 `revisions` 的 manifest 示例使用格式合法的占位 UUID `00000000-0000-4000-8000-000000000000`，用于说明地址格式；无凭据或该文章不属于当前密钥时会读取失败。实际使用前应先读取 `articles=0:10` 集合取得真实 `postId`，再替换示例中的 UUID。
- `articles=0:10` 与 `taxonomy=category:0:10` / `taxonomy=tag:0:10` 示例不依赖已知内部 ID，但仍需要有效 API key 才能成功读取。
- 上游返回的具体 MCP 传输层认证错误形态、空列表时是否仍带分页字段、以及 `articles_get` 对不存在文章的具体错误文本未在真实环境验证；适配器按上述保守规则处理错误与分页。
