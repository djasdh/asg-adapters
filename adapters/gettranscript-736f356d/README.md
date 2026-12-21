# GetTranscript 视频字幕适配器

## 上游

- 适配器 ID：`gettranscript-736f356d`
- 上游仓库：`GetTranscript/gettranscript-mcp`，版本 `0.1.6`
- 上游 MCP 包：`gettranscript-mcp@0.1.6`，提供 stdio 方式
- 远端 MCP 地址：`https://gettranscript.app/mcp`
- 官方页面：`https://gettranscript.app/youtube-transcript-mcp`

## 提供的对象

仅提供 `transcript` 对象，通过 YouTube 视频 ID 独立寻址：

```text
gettranscript-736f356d@transcript=dQw4w9WgXcQ
```

地址中的 `dQw4w9WgXcQ` 为 11 位 YouTube 视频 ID。读取时调用上游 `get_transcript`，固定使用 `format: "txt"`、`timestamps: false`，不传 `save_to`，不写本地文件。

本适配器不提供搜索、视频元数据、批量字幕或任务查询对象。上游虽然提供 `get_transcripts`、`get_job`、`list_jobs`，但其完整响应结构未在给定节选中展示，因此未声明对应对象，避免伪造引用或数据结构。

## 部署方式

网关片段使用 npm stdio 方式启动固定版本：

```text
npx -y gettranscript-mcp@0.1.6
```

部署前需要设置环境变量 `GETTRANSCRIPT_API_KEY`，网关配置通过 `env:GETTRANSCRIPT_API_KEY` 引用该变量。也可将上游替换为远端 `https://gettranscript.app/mcp`；远端支持账户登录授权，或使用 `Authorization: Bearer <key>`、`x-api-key` 请求头。仓库中不包含任何实际凭据。

## 凭据与消耗

本适配器读取字幕需要有效的 GetTranscript API Key。上游说明新账户有 10 个免费 credit，每次读取一个视频消耗 1 个 credit，失败视频会自动退还。

上游 `get_transcript` 标注了 `readOnlyHint: false`，原因是会消耗 credit；适配器不会调用写文件、批量创建或删除操作。

## 未实测情况

- 未使用真实 API Key 对上游执行端到端调用，凭据条件未在部署环境中验证。
- 给定节选在 `src/index.ts` 的 `transcribe` 函数处截断，未展示 `get_transcript` 的完整返回格式和实际错误文案。适配器兼容 `structuredContent` 中的 `transcript`、`text`、`content` 字段以及普通文本内容块，并按错误关键词区分凭据问题和视频不可用问题；这些映射需要在真实凭据下进一步确认。
- 目前只暴露纯文本字幕；未验证 Markdown、SRT、VTT、JSON、CSV 以及时间戳模式的输出。
- 上游默认最多等待约 120 秒；网关超时设为 180 秒。对较长视频或上游排队较慢的情况，未验证是否能在超时内完成。
