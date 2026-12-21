# TranscriptMagic 适配器

## 上游

- 注册表标识：`com.transcriptmagic/transcript-magic`
- 适配器 ID：`transcriptmagic-92325f96`
- 上游名称：TranscriptMagic
- 版本：`1.3.1`
- 仓库：`https://github.com/TranscriptMagic/mcp-server`
- 服务地址：`https://mcp.transcriptmagic.com/mcp`（Streamable HTTP；旧客户端可用 `/sse`，本适配器只使用 `/mcp`）
- 能力来源：公开视频、短视频、Twitch/Kick 片段、Spotify/Apple Podcasts 等链接的转录，以及长任务的异步状态查询。

## 对象与地址

本适配器只声明一个可独立寻址对象 `transcript`：

```text
transcriptmagic-92325f96@transcript=<encodeURIComponent(原始页面链接)>
```

例如：

```text
transcriptmagic-92325f96@transcript=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ
```

`resolve` 会先解码地址并校验为 `http(s)` URL，然后冷启动调用上游 `transcribe`。如果上游返回 `job_id`，适配器继续调用 `get_job_status` 轮询，直到拿到转录正文或任务失败。调用链、URL 编码和任务轮询均封装在插件内。

返回数据始终带 `source_url`；纯文本转录归入 `transcript`，结构化结果保留上游字段并补充 `source_url`。链接仅用于本对象自身，不额外建立其他对象关系。

未实现 `search`：上游虽然有 `list_saved_transcripts`，但现有材料没有给出其参数 Schema，且该能力需要付费账号，因此不据此猜测搜索接口。

## 部署与网关

`gateway.yaml` 为每个实际使用的原生工具各绑定一个远程 MCP 实例：

- `transcriptmagic_transcribe` → `transcribe`
- `transcriptmagic_job_status` → `get_job_status`

两个实例均为 `adapter_only`，不直接暴露给模型。传输方式为 HTTP，地址为 `https://mcp.transcriptmagic.com/mcp`。`transcribe` 单次调用超时设为 120 秒，以覆盖上游约 45 秒后转入异步任务的行为；状态查询超时 30 秒。

## 凭据要求

上游使用 OAuth 2.0（Google 登录），所有工具（包括文档标为免费的 `get_job_status`）都没有匿名访问方式。

网关配置通过环境变量 `TRANSCRIPTMAGIC_ACCESS_TOKEN` 注入 Bearer 访问令牌：

```text
Authorization: env:TRANSCRIPTMAGIC_ACCESS_TOKEN
```

部署时必须提供有效的 TranscriptMagic OAuth 访问令牌；令牌过期或被撤销时，适配器会把上游的认证错误转换为 `OBJECT_AUTH_REQUIRED`。若网关原生支持 MCP OAuth，可由网关负责登录并替换该请求头配置。

README 中未包含任何实际令牌。转录按账号额度计费；额度不足、视频非公开或受年龄限制时，上游会返回错误，适配器会保留为对象错误而不是空壳数据。

## 未实测情况

- 本适配器未在真实 TranscriptMagic 账号和网络环境中执行过。
- 材料只给出了 B 端工具名称与行为说明，没有提供 `transcribe`、`get_job_status` 的完整输入/输出 JSON Schema。实现依据文档中出现的 `url`、`job_id`、`job_id` 异步模式和转录文本字段进行适配；实际字段名或异步状态值若与文档不同，可能需要调整。
- 长转录的 `offset` / `max_chars` 分段读取未实现；当前返回上游默认一次调用给出的正文。
- `list_videos`、`list_saved_transcripts`、`get_saved_transcript`、`transcribe_many` 及提示词模板未适配，避免猜测其参数。
- 轮询最多等待约 2 分钟，超时返回 `OBJECT_TIMEOUT`；超长播客可能需要重试或延长等待时间。
URL 仅作为上游公开内容定位符，不保证所有链接都可转录；私密、受年龄限制或需登录访问的内容会被上游拒绝。
