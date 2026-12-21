# youtube-transcripts-search-summaries-22348287

## 上游与地址

- 上游项目：`gunnargray-dev/youtube-transcripts-mcp`，版本 `1.0.1`
- 仓库：https://github.com/gunnargray-dev/youtube-transcripts-mcp
- MCP 地址：https://parallelstudio--youtube-transcripts-mcp.apify.actor/mcp
- 传输方式：Streamable HTTP
- 上游全部工具为只读；本适配器不调用写操作。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 适配器目录。
2. 在网关进程中设置环境变量 `APIFY_TOKEN`。
3. `gateway.yaml` 中 `Authorization` 使用 `env:APIFY_TOKEN` 占位。该变量需要提供完整的 Authorization 头值，格式为 `Bearer <你的 Apify API 令牌>`，不要把真实令牌写入文件。
4. 该托管端点通过 Apify Actor 提供，需要能调用该 Actor 的 Apify 账号；Actor 按事件计费，失败调用是否计费以上游为准。
5. 未采用本地 npm 启动方式，因为上游 `package.json` 标记为 `private`，且未确认存在可匿名用 `npx` 获取的发布包。

## 可寻址对象

- `youtube-transcripts-search-summaries-22348287@video=<videoId>`：视频元数据视图，内部调用 `get_transcript` 获取视频信息，并关联逐字稿。
- `youtube-transcripts-search-summaries-22348287@transcript=<videoId>`：逐字稿，优先英文，允许自动生成字幕，缺少英文时回退到任意可用字幕。
- `youtube-transcripts-search-summaries-22348287@chapters=<videoId>`：章节，内部调用 `get_video_chapters`。
- `youtube-transcripts-search-summaries-22348287@summary=<videoId>`：抽取式摘要，内部调用 `summarize_transcript`。

`<videoId>` 为 11 位 YouTube 视频 ID。示例：`youtube-transcripts-search-summaries-22348287@transcript=dQw4w9WgXcQ`。

## 搜索能力

搜索入口会调用 `search_videos`，按关键词返回视频结果。每条结果引用统一的 `video=<videoId>` 对象，并输出单行标题、频道、时长、观看量与链接信息（上游返回哪些字段就展示哪些字段）。

## 错误与限制

- 地址格式错误返回 `OBJECT_INVALID_REF`。
- 缺少或错误凭据返回 `OBJECT_AUTH_REQUIRED`。
- 视频不存在、私有、年龄限制、不可播放、无字幕或字幕被禁用时，通常返回 `OBJECT_NOT_FOUND`。
- 上游限流、临时错误或响应结构异常返回 `OBJECT_UNAVAILABLE`。
- 视频、逐字稿、章节和摘要都依赖公开且可读取字幕的视频；搜索条目引用 `video` 对象时也受此限制。

## 未实测说明

交付环境中没有可用 Apify 凭据，因此未对线上端点做过真实调用。代码对 `search_videos` 的结果数组及条目字段做了文档范围内的兼容解析（例如 `results`、`videos`、`items` 以及 `id`、`videoId`），上线前应使用有效令牌实际验证一次搜索和对象解析结果。
