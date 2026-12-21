# YouTube Scraper 适配器

适配器 ID：`youtube-scraper-comments-dislike-est-f1db0f05`。平台身份是 Apify 托管的 MCP 服务与 YouTube 数据，适配器身份是上述独立 ID。

## 上游

- MCP 地址：`https://mcp.apify.com/?tools=fetch-actor-details,yugenox/youtube-scraper`
- 上游 Actor：`yugenox/youtube-scraper`，即 “YouTube Scraper: Comments, Dislike Estimates, No API Key”
- 上游仓库：`ArpitGandhi1934/yugenox-mcp`，证据修订：`b7bd4997d26191c5e6a5389d891ca307876ec7fb`
- 原生工具：`fetch-actor-details`、`yugenox--youtube-scraper`、`get-actor-run`、`get-dataset-items`
- 能力：按搜索词、频道、播放列表或视频 URL 抓取 YouTube 视频统计、热门评论和点踩估计。无需 YouTube API Key。

## 对象与地址

### `video`

- 地址：`youtube-scraper-comments-dislike-est-f1db0f05@video=<11位视频ID>`
- 示例：`youtube-scraper-comments-dislike-est-f1db0f05@video=dQw4w9WgXcQ`
- `data` 保留上游视频行；`videoId` 和 `url` 会补齐。上游返回的热门评论直接内嵌在 `data` 中，不单独生成不可验证的评论地址。
- 如果上游行能解析出频道地址，会返回 `links.channel`。

### `channel`

- 地址：`youtube-scraper-comments-dislike-est-f1db0f05@channel=<@handle或UC开头的频道ID>`
- 示例：`youtube-scraper-comments-dislike-est-f1db0f05@channel=@MrBeast`
- 示例：`youtube-scraper-comments-dislike-est-f1db0f05@channel=UCX6OQ3DkcsbYNE6H8uQQuVA`
- 按频道 URL 调用上游抓取，`data.channel` 为从上游行提取的频道元数据，`data.videos` 为内嵌的视频行数组。
- 如果结果中存在可解析的视频 ID，会返回 `links.video` 指向第一条可定位的视频。

## 搜索

搜索入口 ID：`gateway.search:youtube-scraper-comments-dislike-est-f1db0f05`。

`search(query, options, ctx)` 会读取 Actor 输入 Schema，识别搜索词字段，调用上游 Actor，并把结果行转成 `video` 或 `channel` 引用和单行文本摘要。`options.recallLimit` 默认 5，最大 20；每次搜索都会实际触发一次上游 Actor 运行并产生 Apify 用量费用。

## 部署

1. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。
2. 设置环境变量 `APIFY_AUTHORIZATION`，值必须是完整的 Authorization 头，例如 `Bearer <Apify API Token>`。不要把 Token 写进 YAML、README 或代码。
3. 启动网关。适配器只通过 `ctx.mcp.call` 访问上游，不直接访问网络。
4. 确认网关能解析 `index.mjs` 并加载 `yts_actor_details`、`yts_actor`、`yts_actor_run`、`yts_dataset_items` 四个绑定。

## 凭据要求

- 需要 Apify 账号授权。上游支持 OAuth 登录，也支持自己的 Apify API Token。
- 网关当前通过 `Authorization: env:APIFY_AUTHORIZATION` 注入 Token；如果使用 OAuth，需要网关或客户端支持交互式 OAuth，否则请使用 API Token。
- 该 Actor 按结果计费，视频抓取、频道抓取和关键词搜索都会产生费用。适配器不调用 `abort-actor-run` 等写操作，只做读取、运行查询和轮询状态。

## 未实测情况

- 本文件未在真实 Apify 账号下联网实测，因为环境未提供可用凭据。
- 工具名来自上游 README 的明确说明；辅助工具参数按 Apify MCP 常见命名使用，未在本次任务中实际验证。
- Actor 输入字段不硬编码：适配器先调用 `fetch-actor-details`，从返回的输入 Schema 中按字段名和标题识别搜索词、视频、频道与数量字段。如果上游返回结构变化，可能返回 `UPSTREAM_SCHEMA_UNAVAILABLE`。
- 输出行字段同样未做固定 Schema 断言；视频 ID、频道地址和摘要字段按常见字段名提取。若上游实际输出字段名不同，需要根据真实响应调整 `index.mjs` 中的字段列表。
- 分页未实现：每次只读取当前 Actor 运行返回的数据集条目，数量由识别出的 limit 字段控制。
