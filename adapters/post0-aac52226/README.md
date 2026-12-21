# Post0 单源适配器（post0-aac52226）

## 上游与身份

- 上游 MCP：`https://post0.ai/api/mcp-oauth-dynamic`
- 平台身份：Post0
- 适配器身份：`post0-aac52226`
- 本适配器只读，不调用发布、生成、删除、排程、上传等写入工具。
- 上游是 OAuth 动态客户端 MCP。适配器本身不完成浏览器 OAuth 授权，部署方需要预先取得可用的 Bearer 访问令牌，并通过环境变量注入。

## 凭据与部署

`gateway.yaml` 中两个上游工具均通过 HTTP MCP 连接，并读取：

```text
POST0_AUTHORIZATION=Bearer <有效的 Post0 OAuth 访问令牌>
```

`gateway.yaml` 只写 `env:POST0_AUTHORIZATION` 占位，不包含实际凭据。不要把令牌写入仓库或 README。

部署时：

1. 在网关环境中设置 `POST0_AUTHORIZATION`。
2. 将 `gateway.yaml` 中的 source 与 extension 片段合并到网关配置。
3. 确认网关已加载 `post0-aac52226` 扩展及其 `index.mjs`。
4. 使用已授权账号的令牌读取对象。

若未设置令牌、令牌过期或 OAuth 授权被撤销，上游返回未授权错误，`resolve` 会抛出 `OBJECT_AUTH_REQUIRED`。本适配器没有找到无需凭据即可通过 MCP 读取的公开动态数据工具，因此没有提供匿名示例。

## 绑定的上游工具

| 网关私有 source | 上游 MCP 工具 | 用途 |
| --- | --- | --- |
| `post0_aac52226_posts_list` | `posts-list` | 读取当前授权工作区的帖子列表页 |
| `post0_aac52226_media_list` | `media-list` | 读取当前授权工作区的媒体列表页 |

工具名依据仓库中 `posts.list.tool.ts`、`media.list.tool.ts` 的命名及 MCP 暴露约定确定；由于没有可用凭据，本次未对线上真实工具名、参数 Schema 和返回结构进行实测。

## 业务输入

调用方只使用对象 ref，不需要先取内部 ID，也不需要先执行搜索。

| 对象类型 | 地址格式 | 示例 | 输入含义 |
| --- | --- | --- | --- |
| `post-list` | `post0-aac52226@post-list=<page>` | `post0-aac52226@post-list=1` | 读取帖子列表第 `<page>` 页 |
| `post` | `post0-aac52226@post=<page>:<index>` | `post0-aac52226@post=1:0` | 读取第 `<page>` 页中的第 `<index>` 条帖子，索引从 0 开始 |
| `media-list` | `post0-aac52226@media-list=<page>` | `post0-aac52226@media-list=1` | 读取媒体列表第 `<page>` 页，包含图片和视频引用 |
| `image` | `post0-aac52226@image=<page>:<imageIndex>` | `post0-aac52226@image=1:0` | 读取第 `<page>` 页中的第 `<imageIndex>` 个图片，索引从 0 开始 |
| `video` | `post0-aac52226@video=<page>:<videoIndex>` | `post0-aac52226@video=1:0` | 读取第 `<page>` 页中的第 `<videoIndex>` 个视频，索引从 0 开始 |

`image=1:0` 和 `video=1:0` 只有在授权账号的第 1 页媒体中确实存在对应类型媒体时才能读到数据；若该页没有对应类型，会返回 `OBJECT_NOT_FOUND`，应改用 `media-list` 的 `links` 翻页或在 Agent 中根据 `media-list` 的候选继续定位。

## 业务输出

- `post-list`：返回 `type: "post-list"`，`data.page` 为页码，`data.items` 为引用记录数组。每条记录包含：
  - `ref`：可直接冷启动读取的 `post` 地址；
  - `text`：从上游帖子内容、标题等字段提取的摘要文本。
- `post`：返回 `type: "post"`，`data` 为上游帖子记录。
- `media-list`：返回 `type: "media-list"`，`data.items` 为引用记录数组。每条记录按上游媒体类型生成 `image` 或 `video` 地址：
  - `ref`：可读取的 `image` 或 `video` 地址；
  - `text`：从名称、路径、URL 等字段提取的摘要文本。
- `image` / `video`：返回对应 `type`，`data` 为上游媒体记录。
- 集合页在能判断下一页时返回顶层 `links.next`，`page > 1` 时返回 `links.prev`。`links` 中只提供引用和说明，不预取下一页。

## 必要的中间转换

1. 解析 ref 中的类型、页码、行内索引或同类型媒体序号。
2. 只通过 `ctx.mcp.call` 调用私有上游工具。
3. 优先使用 MCP `structuredContent`；没有时读取 `content` 中的文本并解析 JSON。
4. 对上游 `isError` 或空响应抛出错误；未授权类错误映射为 `OBJECT_AUTH_REQUIRED`，其余映射为 `UPSTREAM_ERROR`。
5. 帖子列表兼容响应中的 `posts`、`items`、`results` 数组；媒体列表兼容 `media`、`items`、`results` 数组。
6. 将列表行转换为可解析的 ref。帖子使用「页码 + 行索引」定位；媒体按类型和该页内同类型序号定位。
7. 媒体类型根据 `type`、`mimeType`、`mime`、扩展名、名称或 URL 判断是否为视频，未识别为视频时归为图片。
8. 翻页优先读取上游 `hasMore`、`hasNext`、`totalPages`、`total` 等元数据；没有元数据时以本轮返回不少于 20 条作为存在下一页的保守判断。

## 搜索能力

未声明 `provides: ["search"]`，也未导出搜索运行时。仓库证据中没有可确认的通用搜索 MCP 工具，因此不把列表工具包装成搜索能力；分页候选由 `post-list` 与 `media-list` 的 `links` 提供，跨对象组合、筛选和分析由 Agent 在 Python 中完成。

## 未实测与限制

- 没有可用凭据，因此全部读取路径均未对真实 Post0 MCP 服务实测。
- 两个上游工具的实际参数 Schema 未在节选中给出；本实现向 `posts-list`、`media-list` 传入 `page` 数字参数，并假设页码从 1 开始。若上游不接受 `page` 或页码基准不同，分页会失效。
- 帖子与媒体的记录结构未在节选中给出；实现只按常见字段提取摘要，并原样返回上游记录，不伪造字段或 ID。
- `post`、`image`、`video` 的地址基于列表页位置而非上游稳定主键。若上游列表内容发生变化，同一位置可能对应不同记录；需要稳定业务定位时，应重新读取列表并比较记录内容。
- 上游列表若使用不同的数组字段名或返回非 JSON 文本，适配器会抛出 `UPSTREAM_ERROR`，不会把错误文本当成业务对象。
- 未实现 OAuth 交互登录、令牌刷新、写入、发布、生成、删除能力。
