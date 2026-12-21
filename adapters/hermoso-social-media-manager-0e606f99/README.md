# Hermoso 社交媒体管理适配器

## 身份与范围

- 上游平台：Hermoso（`https://app.hermoso.ai`），MCP 远端地址为 `https://app.hermoso.ai/mcp?tools=app-social&src=registry`。
- 适配器身份：`hermoso-social-media-manager-0e606f99`，仅作为 ASG 单源适配器名称使用，不改变 Hermoso 自身的平台身份。
- 只读能力：读取已连接渠道、渠道列表、帖子详情、帖子列表页、评论/私信收件箱页。
- 不提供发帖、排期、回复评论或私信等写操作。
- 不提供 `search` 引擎：当前证据中没有 Hermoso 的搜索型原生工具，也没有可匿名读取的公开动态数据，因此 `provides` 为空数组。

## 业务输入与输出

所有业务地址都由适配器在 `resolve` 中解析，调用方不需要先取得上游内部 ID。

### channel

- 输入：`hermoso-social-media-manager-0e606f99@channel=<channelId>`。
- 处理：调用上游 `list_channels`，在返回的渠道列表中按 ID 精确匹配。
- 输出：`type: "channel"`，`data` 为上游返回的渠道对象。
- 找不到匹配渠道时返回 `OBJECT_NOT_FOUND`。

### post

- 输入：`hermoso-social-media-manager-0e606f99@post=<postId>`。
- 处理：调用上游 `get_post`，参数为 `{ id: <postId> }`；兼容 `{ post }`、`{ item }`、`{ posts: [...] }` 或直接返回帖子对象。
- 输出：`type: "post"`，`data` 为帖子对象；若帖子带有渠道 ID，则在顶层 `links.channel` 给出可解析的 `channel` 引用，不预取渠道。
- 找不到帖子时返回 `OBJECT_NOT_FOUND`。

### collection

- 输入：
  - `hermoso-social-media-manager-0e606f99@collection=channels`：渠道列表页。
  - `hermoso-social-media-manager-0e606f99@collection=posts`：帖子第一页。
  - `hermoso-social-media-manager-0e606f99@collection=posts:cursor=<token>`：帖子后续页。
- 处理：
  - 渠道：调用 `list_channels`，把每个渠道转成 `{ ref: "...@channel=<id>", text }`。
  - 帖子：调用 `list_posts`，参数为 `{ limit: 20 }` 或 `{ limit: 20, cursor }`；把每条帖子转成 `{ ref: "...@post=<id>", text }`。
- 输出：`type: "collection"`，`data.items` 为引用记录数组；上游返回下一页游标时，顶层 `links.next` 给出后续页引用。渠道列表不生成翻页链接。

### inbox

- 输入：
  - `hermoso-social-media-manager-0e60699@inbox=first`（示例格式见 manifest）。
  - 实际格式以 manifest 为准：`hermoso-social-media-manager-0e606f99@inbox=first` 或 `hermoso-social-media-manager-0e606f99@inbox=cursor=<token>`。
- 处理：调用 `list_inbox`，参数为 `{ limit: 20 }` 或 `{ limit: 20, cursor }`。
- 输出：`type: "inbox"`，`data.items` 直接内嵌收件箱行数据（评论/私信等没有独立业务地址），并保留上游返回的其他字段；有下一页游标时给出 `links.next`。

## 上游工具与中间转换

| 网关实例 | 上游原生工具 | 调用参数 | 中间转换 |
| --- | --- | --- | --- |
| `hermoso_social_list_channels` | `list_channels` | `{}` | 从 `channels`、`accounts`、`items`、`data`、`results` 或顶层数组中提取渠道数组；单渠道按 ID 精确查找。 |
| `hermoso_social_list_posts` | `list_posts` | `{ limit: 20 }`，翻页时增加 `cursor` | 从 `posts`、`items`、`data`、`results` 或顶层数组中提取帖子数组；提取 `nextCursor`、`next_cursor`、`nextPageToken`、`next_page_token`、`cursor`、`pageToken` 作为下一页游标。 |
| `hermoso_social_get_post` | `get_post` | `{ id }` | 兼容 `{ post }`、`{ item }`、`{ posts: [...] }` 或直接帖子对象；校验帖子 ID 或存在性。 |
| `hermoso_social_list_inbox` | `list_inbox` | `{ limit: 20 }`，翻页时增加 `cursor` | 从 `items`、`threads`、`messages`、`conversations`、`inbox`、`data`、`results` 或顶层数组中提取收件箱数组。 |

MCP 返回优先读取 `structuredContent`；没有时把 `content` 中的文本块拼接为 JSON 解析。上游 `isError` 为真时转为适配器错误：认证类信息返回 `OBJECT_AUTH_REQUIRED`，未找到类信息返回 `OBJECT_NOT_FOUND`，其他返回 `UPSTREAM_ERROR`。地址格式非法返回 `OBJECT_INVALID_REF`；响应结构不可识别返回 `UPSTREAM_INVALID_RESPONSE`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 合并到网关配置，并保留 `extensions.hermoso-social-media-manager-0e606f99.mcp_sources` 中的四个私有绑定。
3. 四个绑定均使用远端 Streamable HTTP MCP，地址为 `https://app.hermoso.ai/mcp?tools=app-social&src=registry`，请求头通过 `Authorization: "env:HERMOSO_MCP_TOKEN"` 注入。
4. 该适配器没有额外 npm 依赖，`index.mjs` 为单文件 ESM，直接由网关加载。

## 凭据要求与条件

- 远端 MCP 需要 Hermoso 账号登录后的访问令牌；调用前需在 Hermoso 中连接至少一个社交渠道，否则渠道、帖子、收件箱可能为空。
- 在部署环境中设置 `HERMOSO_MCP_TOKEN`。由于网关只替换 `env:NAME` 为环境变量原值，环境变量中应包含完整的 `Authorization` 值（例如 `Bearer <token>`）。不得把真实令牌写入本扩展包或仓库。
- 若远端要求交互式 OAuth 授权而不是静态 Bearer 头，则需要先在 Hermoso 侧完成授权并取得访问令牌，或由网关侧支持 OAuth 刷新；本适配器不实现 OAuth 流程。
- 所有示例地址仅展示可解析的 ID 格式；实际数据需要有效凭据和已连接渠道才能读取，没有可匿名验证的公开示例。

## 未实测情况

- 未使用真实 Hermoso 账号或令牌进行线上调用验证。
- 提供的输入节选未包含 `app-social` 的完整 `tools/list` 与入参 Schema；本包中的工具名、`limit`/`cursor` 参数及响应字段提取逻辑依据仓库中 `publish`、`inbox`、`channels` 模块的命名约定和通用 MCP 响应结构实现。部署前应以远端 `tools/list` 核对四个原生工具名称、参数名和返回字段；如不一致，只需调整 `gateway.yaml` 中的 `tool` 以及 `index.mjs` 中对应的调用参数和 `listFrom` 键名。
- 未验证真实环境中的分页游标字段、时区/权限错误文案及空列表返回形态。
