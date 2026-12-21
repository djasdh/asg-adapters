# TranscriptFetch 适配器

## 上游

- 服务：TranscriptFetch MCP
- 上游仓库：`TranscriptFetch/youtube-tiktok-instagram-transcript-mcp`
- 远端 MCP 地址：`https://transcriptfetch.com/mcp`
- 使用的 npm 包：`transcriptfetch-mcp@0.3.2`
- 适配器标识：`transcriptfetch-7c6fd964`

本适配器只读调用以下上游工具：

- `get_transcript`：读取单个视频的文字稿。
- `search_videos`：按关键词搜索视频。
- `list_channel_videos`：读取频道、TikTok 或 Instagram 主页的视频列表。

不调用任何写操作。

## 对象与地址

### transcript

地址格式：

```text
transcriptfetch-7c6fd964@transcript=<URL 编码后的视频 URL、分享链接或视频 ID>
```

示例：

```text
transcriptfetch-7c6fd964@transcript=https%3A%2F%2Fyoutu.be%2FaircAruvnKk
```

读取时调用 `get_transcript`，并把上游返回的 JSON 对象作为 `data` 返回。该对象可由已知视频地址直接冷启动定位，不依赖搜索或会话历史。

### channel

地址格式：

```text
transcriptfetch-7c6fd964@channel=<URL 编码后的频道标识、主页 URL 或账号名>
```

示例：

```text
transcriptfetch-7c6fd964@channel=@lexfridman
```

读取时调用 `list_channel_videos`。上游返回对象中的视频列表直接保留在 `data` 中，不额外生成无法独立解析的视频引用。

## 搜索

提供搜索入口 `gateway.search:transcriptfetch-7c6fd964`：

- 调用 `search_videos`，以 `query` 传递关键词。
- 从上游结果中读取 `videos` 数组，并优先使用 `url`，其次使用 `video_id` 或 `videoId` 生成 `transcript` 引用。
- 返回文本保持单行，避免被拆分。
- `options.recallLimit` 只限制最终返回条数，不改变上游查询语义。

## 部署

`gateway.yaml` 使用 `npx` 启动固定版本的 `transcriptfetch-mcp@0.3.2`，通过 stdio 连接。运行环境需要 Node.js 18 或更高版本，并能访问 npm 与 TranscriptFetch API。

每个上游工具绑定为独立 MCP 源，全部挂在 `extensions.transcriptfetch_7c6fd964.mcp_sources` 下。

## 凭据要求

需要设置环境变量 `TRANSCRIPTFETCH_API_KEY`，值为 TranscriptFetch 控制台签发的 API Key。网关配置只使用 `env:TRANSCRIPTFETCH_API_KEY` 占位，不包含实际密钥。

上游文字稿读取、视频搜索和频道视频列表需要有效密钥及可用额度；上游说明中部分成功结果按次计费，失败结果不收费。缺少、无效或无权限的密钥会表现为上游错误，适配器在可识别认证失败时抛出 `OBJECT_AUTH_REQUIRED`。

当前没有已确认的免凭据读取方式。

## 未实现与未实测

- 未声明独立的 `video` 对象：现有材料只证明可以通过 `get_transcript` 读取视频文字稿，没有可验证的按视频 ID 直接读取视频元数据的上游工具。
- 未声明 `playlist` 对象：材料未提供可验证的真实播放列表示例。
- 未声明 `api` 对象：`get_credits` 返回账户额度，不是用户检索内容所需的核心业务对象。
- 未进行在线实测，未验证真实 API Key、实际计费、返回字段的完整形状以及大段文字稿的响应大小。实现仅依据给出的 README、工具路由代码和响应字段证据。
