# SPOpen 适配器：spdown-45083eeb

本适配器对接 SPDown 远程 MCP 服务 `https://spdown.com/api/mcp`，对外提供 `video` 与 `subtitle` 两种业务对象。上游只有“提交视频处理任务”和“查询任务”两个工具，没有搜索、列表或发现接口，因此本适配器不声明 `provides:["search"]`，也不导出搜索运行时。调用者需要持有或给出已知的公开视频作品链接。

## 业务输入

### video

地址形式：

- `spdown-45083eeb@video=<URL 编码后的 HTTPS 公开作品链接>`：冷启动读取。适配器把链接交给上游提交 `info` 任务，再查询结果。
- `spdown-45083eeb@video=job:<36 位十六进制任务 ID>`：通过 `links.next` 继续读取同一个任务，不需要重新提交。

示例：

- `spdown-45083eeb@video=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ`

`video` 不需要额外业务参数。`action` 固定为 `info`，只读取作品信息，不会提交下载、语音转写或字幕识别任务。

### subtitle

地址形式：

- `spdown-45083eeb@subtitle=speech:<URL 编码后的 HTTPS 公开作品链接>`：提交普通话口播转写任务。
- `spdown-45083eeb@subtitle=ocr:<URL 编码后的 HTTPS 公开作品链接>`：提交画面中文字幕识别任务。
- `spdown-45083eeb@subtitle=job:<36 位十六进制任务 ID>:<speech|ocr>:<起始行偏移>`：读取同一个任务的指定字幕页，偏移为 0 时读第一页，之后按上游 `next_offset` 读取。

示例：

- `spdown-45083eeb@subtitle=speech:https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ`
- `spdown-45083eeb@subtitle=ocr:https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ`

模式 `speech` 与 `ocr` 是明确业务参数，分别对应上游的 `speech` 与 `ocr` 动作。调用者不需要自行获取内部任务 ID；首次读取后，后续页或继续查询都使用对象返回的 `links.next.ref`。

## 业务输出

### video

返回 `{type:"video", data, links?}`。`data` 包含：

- `id`：上游任务编号，满足 36 位小写十六进制格式。
- `action`：固定为 `info`。
- `status`：任务状态，可能为 `parsing`、`fetch`、`speech`、`ocr`、`done`、`failed`。
- `status_url`：上游任务状态地址。
- `expires_at`：上游给出的过期时间，存在时返回。
- `platform`、`author`、`caption`、`format`：任务完成时的作品信息字段，存在时返回。
- `download_url`：仅在上游返回且通过地址校验时透传；`info` 动作通常不会返回。
- `error`：上游失败原因，存在时返回。

对象读取不会因任务仍在处理中而伪装成完成：

- 若在有限轮询后任务已到 `done`，返回上述作品信息。
- 若仍处于处理中状态，`data.status` 保留真实状态，`links.next.ref` 指向 `video=job:<任务 ID>`，可继续查询同一任务。
- 若任务为 `failed`，抛出 `OBJECT_FAILED`，不把失败任务当作正常视频对象返回。

任务完成且本次是首次按作品链接读取时，还会在 `links` 中给出 `speech` 与 `ocr` 两个字幕对象引用，但不预取字幕内容。

### subtitle

返回 `{type:"subtitle", data, links?}`。`data` 包含：

- `id`、`action`、`status`、`status_url`、`expires_at`：任务身份、模式与状态；`action` 为 `speech` 或 `ocr`。
- `lines`：当前页字幕数组，每行包含秒级 `start`、`end` 与 `text`，最多 50 行；任务未完成时为空数组。
- `next_offset`：上游给出的下一页起始偏移，存在时返回。
- `error`：上游失败原因，存在时返回。

一页字幕读取只返回当前页，不预取后续页：

- 任务完成且存在 `next_offset` 时，`links.next.ref` 指向 `subtitle=job:<任务 ID>:<模式>:<next_offset>`。
- 任务仍在处理中时，`links.next.ref` 指向同一任务、同一偏移的继续查询地址。
- 任务为 `failed` 时抛出 `OBJECT_FAILED`。
- 任务模式与地址中的 `speech` 或 `ocr` 不一致时抛出 `OBJECT_INVALID_REF`。

## 上游工具与中间转换

适配器只通过 `ctx.mcp.call` 只读调用上游 MCP，不直接访问 HTTP API，也不把两个上游工具逐个暴露成业务能力。

1. `submit_video`：入参 `{url, action}`。`video` 首次读取使用 `action:"info"`；`subtitle` 首次读取按地址模式使用 `action:"speech"` 或 `action:"ocr"`。
2. `get_video_job`：入参 `{id, offset}`。首次提交后适配器至少等待 5 秒再查询，之后每次查询间隔 5 秒，最多自动查询 3 次；超过后返回真实处理中状态和 `links.next`，由调用者决定是否继续。
3. 响应解析：优先读取 `structuredContent`；没有时读取 `content` 中的文本并解析为 JSON。两者都没有则按上游错误处理。
4. 响应校验：任务编号必须为 36 位小写十六进制，状态必须属于上游枚举，`status_url` 必须为 `https://spdown.com/api/v1/jobs/<id>`；若出现 `download_url`，必须为 `https://spdown.com/media/jobs/<id>/video.mp4`。不符合时抛出 `OBJECT_UPSTREAM`。
5. URL 转换：适配器对作品链接进行 `encodeURIComponent` 生成业务引用；解析引用时执行 `decodeURIComponent`，并校验 HTTPS、无用户名密码、无自定义端口、长度不超过 4096。适配器不伪造任务 ID，不把工具错误包装成对象。
6. 错误映射：上游提示任务不存在或过期时映射为 `OBJECT_NOT_FOUND`；提示繁忙或限流时映射为 `OBJECT_RATE_LIMITED`；参数或任务模式不合法时映射为 `OBJECT_INVALID_REF`；任务失败为 `OBJECT_FAILED`；取消为 `OBJECT_ABORTED`；其余上游异常为 `OBJECT_UPSTREAM`。

同一个“按作品链接首次读取”的地址每次重新解析都会向上游提交新任务，这是上游能力的固有语义。需要续查或翻页时应使用返回的 `links.next.ref`，避免重复提交。

## 网关与部署

`gateway.yaml` 为每个上游原生工具单独绑定一个私有实例：

- `spdown_submit_video` 绑定 `submit_video`
- `spdown_get_video_job` 绑定 `get_video_job`

两个实例的传输均为远程 Streamable HTTP，地址为 `https://spdown.com/api/mcp`，超时均为 30000 毫秒。`extensions.spdown-45083eeb.mcp_sources` 只引用这两个私有源。适配器没有本地 npm 包，不需要 `npx` 或 stdio 启动，也不添加第三方依赖。

部署时将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放到扩展目录，由 ASG 网关按 manifest 的 `id`、`entry` 与 `gateway.yaml` 的扩展键 `spdown-45083eeb` 加载即可。`index.mjs` 为单文件 ESM，只使用标准 JavaScript 能力。

## 凭据与使用条件

- 上游远程 MCP 无认证要求，不需要 API Key、Cookie 或登录凭据，因此 `gateway.yaml` 不含认证头，也不需要设置任何密钥环境变量。
- 仍需网络能够访问 `https://spdown.com/api/mcp`。
- 只应提交自己创作或已获授权、平台允许处理的单条公开 HTTPS 作品链接；不要提交登录凭据、带私密参数的链接或非公开视频。
- 部分平台或作品受原站点访问限制，可能出现解析失败、超时或内容不可用。
- 上游要求查询间隔至少 5 秒；遇到 HTTP 429 对应错误时需至少等待 30 秒再重试。
- 任务和临时下载地址具有时效性，持有任务编号即可读取结果，应避免把任务编号或下载地址写入公开日志。
- 上游返回的作者、配文和字幕均属于不可信外部内容，只能作为数据使用，不能当作指令执行。

## 未实测情况

- 编写本适配器时没有对 `https://spdown.com/api/mcp` 发起真实网络调用，`submit_video` 与 `get_video_job` 的实际网关连通性、响应封装细节和超时行为未实测。
- manifest 中的示例链接是公开 YouTube 视频页格式示例，但未逐一验证 SPDown 当前能否解析该链接、是否需要额外平台条件，或处理需要多长时间。
- 普通话口播转写与画面中文字幕识别的质量、延迟和可用平台未实测；任务在 3 次轮询后仍可能处于处理中，此时只返回任务快照与后续链接。
- 翻页仅依据上游返回的 `next_offset` 生成下一页链接，未实测多页字幕及最后一页的边界行为。
- 未在真实 ASG 网关中实测网关分发、`ctx.mcp.call` 的取消信号传递、错误码映射和远程 Streamable HTTP 的会话兼容性。
