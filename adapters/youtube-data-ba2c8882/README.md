# YouTube Data 适配器（youtube-data-ba2c8882）

## 上游与地址

- 上游：`musama000/talcoe-mcp-servers` 的 `servers/youtube-data`，通过 Apify 托管 MCP 提供 Talcoe 的 YouTube 数据工具。
- 远端 MCP 地址：`https://mcp.apify.com/?tools=talcoe/youtube-transcripts,talcoe/youtube-comments,talcoe/youtube-channel-videos,talcoe/youtube-search-videos,talcoe/youtube-video-details`
- 适配器 ID 与平台分离：适配器 ID 为 `youtube-data-ba2c8882`，平台是 YouTube 数据，运行在 Apify 托管 MCP 之上。
- 声明对象：`video`、`transcript`、`comment`、`channel`；另提供搜索入口 `gateway.search:youtube-data-ba2c8882`。

## 部署与凭据

将 `gateway.yaml` 的五组 MCP 源和扩展绑定加入网关配置即可，无需安装依赖或本地启动进程。

上游要求 Apify API Token，并以 `Authorization: Bearer <apify-api-token>` 形式发送。请设置环境变量 `APIFY_API_TOKEN`，其值应为完整的 `Bearer <apify-api-token>`（包含 `Bearer ` 前缀）。`gateway.yaml` 中只使用 `env:APIFY_API_TOKEN` 占位，未写入任何实际凭据。没有 Token 或 Token 无效时，读取会失败；该适配器不假设存在任何可用凭据。

调用会向 Apify 账户计费：字幕、评论、频道视频、搜索和视频详情按上游 Store 价格及每次运行的启动费用结算。网关账号需要具备相应额度和权限。

## 对象与定位

- `youtube-data-ba2c8882@video=jNQXAC9IVRw`：读取视频详情，调用 `talcoe--youtube-video-details`。
- `youtube-data-ba2c8882@transcript=jNQXAC9IVRw`：读取该视频的字幕/转录，调用 `talcoe--youtube-transcripts`；没有字幕时返回 `OBJECT_NOT_FOUND`。
- `youtube-data-ba2c8882@comment=jNQXAC9IVRw`：读取该视频的评论线程，调用 `talcoe--youtube-comments`。这是视频级评论列表，不是单条评论；上游没有提供可用作独立引用的稳定评论地址，评论作为行内数据返回。
- `youtube-data-ba2c8882@channel=@Fireship`：读取频道公开视频列表，调用 `talcoe--youtube-channel-videos`；每个视频转为可解析的 `video` 引用。也支持 `UC` 开头的频道 ID。

视频 ID 固定为 11 位 YouTube 视频 ID。`transcript` 与 `comment` 都通过同一视频 ID 派生，因此无需先调用其他对象即可冷启动读取。`links` 仅用于返回可解析的视频反向关联；频道结果中的 `items` 使用视频引用。

## 搜索

搜索入口调用 `talcoe--youtube-search-videos`，把关键词作为查询发送，并将返回结果转换为 `youtube-data-ba2c8882@video=<id>` 引用。上游未返回结果时搜索成功但结果为空；上游错误或凭据失败时返回 `{ok:false, error:{kind:'api'}}`。`recallLimit` 仅在本地截断结果条数，不改变上游计费或抓取数量。

## 未实测与实现边界

本适配器未在真实 Apify 账户和真实 YouTube 数据上实测，所有结论仅来自任务提供的注册信息、README 工具说明和字段示例。任务材料没有给出五个工具的完整输入 JSON Schema，因此实现按文档语义使用 `videoUrls`、`channelUrls`、`searchQueries` 作为上游入参，并兼容常见的数组或包裹字段输出；如果实际工具的字段名、输出包裹结构或计费行为与文档不同，需要以真实 `tools/list` 或一次实际调用结果校正。没有调用任何写操作，也没有访问 YouTube 账号私有数据。
