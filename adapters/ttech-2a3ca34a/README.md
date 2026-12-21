# TTech API 适配器（ttech-2a3ca34a）

## 范围与依据

上游是 TTech API 的远程 MCP 服务：`https://mcp.ttechapi.com/mcp`。材料中明确给出了 YouTube 相关工具的名称、主要参数、分页方式和 OAuth 登录要求，因此本适配器只实现这些可查证的 YouTube 数据能力。

材料还列出了公司、汇率、行情等工具名称，但没有提供这些工具的参数和响应结构，故未将其包装成业务对象，避免猜测接口。

## 业务能力

### 1. 搜索视频

- 搜索入口：`gateway.search:ttech-2a3ca34a`
- 业务输入：关键词查询字符串；`options.recallLimit` 控制最多返回多少条，默认 10，最大 50。
- 上游工具：`youtube_search`
- 中间转换：固定附加 `type: "video"`，只取视频候选；从上游响应中递归提取带 11 位 YouTube 视频 ID 的条目，生成 `ttech-2a3ca34a@video=<视频ID>` 引用，并把标题、描述压成单行文本。
- 输出：`{ ok, latencyMs, results: [{ ref, text }] }`。失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 说明：材料没有给出 `youtube_search` 的响应 JSON Schema。当前实现兼容 `results`、`items`、`videos`、`data` 等常见承载位置，以及 `id`、`videoId`、`id.videoId`、带 `v=` 的 URL 等视频标识；若真实响应使用其他字段，需要按实际结构收紧提取逻辑。

### 2. 读取对象

| 对象 type | 业务地址格式 | 业务输入 | 上游工具及参数 | 输出与转换 |
| --- | --- | --- | --- | --- |
| `video` | `ttech-2a3ca34a@video=<11位视频ID或URL编码>` | 视频 ID 或 YouTube 视频 URL | `youtube_video`，参数 `{ id }` | 原样返回上游对象到 `data`。能从地址中识别出 11 位视频 ID 时，附加 `links.transcript` 和 `links.comments`，不预取它们。 |
| `channel` | `ttech-2a3ca34a@channel=<频道ID、@handle或URL编码>[;cursor=<续页标记>]` | 频道 ID、`@handle`、频道 URL；可选续页标记 | `youtube_channel`，参数 `{ id, cursor? }` | 原样返回 `data`。若 `data.continuation` 是非空字符串，生成 `links.next`，其中携带原频道标识和未经改动的续页值。 |
| `playlist` | `ttech-2a3ca34a@playlist=<播放列表ID或含list=的URL编码>[;cursor=<续页标记>]` | 播放列表 ID 或含 `list=` 的 URL；可选续页标记 | `youtube_playlist`，参数 `{ id, cursor? }` | 原样返回 `data`。若存在 `data.continuation`，生成 `links.next` 并保留播放列表标识。 |
| `transcript` | `ttech-2a3ca34a@transcript=<11位视频ID>[;lang=<语言代码>]` | 视频 ID；可选字幕语言代码，如 `en`、`es`、`pt` | `youtube_transcript`，参数 `{ id, lang? }` | 原样返回 `data`。不传 `lang` 时由上游使用默认语言。没有字幕时按上游错误返回，不猜测内容。 |
| `comments` | `ttech-2a3ca34a@comments=<11位视频ID>[;sort=top\|newest][;cursor=<续页标记>]` | 视频 ID；可选排序 `top` 或 `newest`；可选续页标记 | `youtube_comments`，参数 `{ id, sort_by?, cursor? }` | 原样返回 `data`。若存在 `data.continuation`，生成 `links.next`，保留原排序并携带续页值。 |

地址中的分号是字段分隔符，值内若含分号、百分号、空格等保留字符，应先做 URL 编码。适配器会对地址字段做一次解码；生成 `links.next` 时再编码，解析时还原，因此续页值不会因地址编码而改变。

## 引用与分页规则

- 视频引用示例：`ttech-2a3ca34a@video=dQw4w9WgXcQ`
- 频道引用示例：`ttech-2a3ca34a@channel=@YouTube`
- 播放列表引用示例：`ttech-2a3ca34a@playlist=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI`
- 字幕引用示例：`ttech-2a3ca34a@transcript=8jPQjjsBbIc;lang=en`
- 评论引用示例：`ttech-2a3ca34a@comments=dQw4w9WgXcQ`

上述示例中的 ID 来自公开 YouTube 标识，但本适配器未在真实 TTech 账户下逐一验证其可读性。

所有对象读取都只依赖地址本身，不需要先调用搜索、列举工具或建立会话。后续页只通过 `links.next` 暴露，不自动预取；跨对象组合、筛选、分析和导出由调用方决定。

## 上游工具与中间转换汇总

使用的上游工具共六个：

1. `youtube_search`
2. `youtube_video`
3. `youtube_channel`
4. `youtube_playlist`
5. `youtube_transcript`
6. `youtube_comments`

适配器只通过 `ctx.mcp.call` 调用这些工具。读取类工具返回的 `structuredContent` 优先使用；没有结构化内容时，解析文本内容中的 JSON；如果文本不是 JSON，则包装为 `{ text }` 返回。上游返回的 `isError` 响应不会被当成业务对象。

错误映射：

- `OBJECT_INVALID_REF`：地址格式错误、字段重复、排序值非法或编码非法。
- `OBJECT_AUTH_REQUIRED`：上游提示 OAuth、登录、认证或 401 类错误。
- `OBJECT_NOT_FOUND`：上游提示对象不存在或 404。
- `OBJECT_READ_FAILED`：其他上游读取错误、空响应或对象读取得到非对象数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入名为 `ttech-2a3ca34a` 的扩展目录，保持清单中的 `entry` 为 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions.ttech-2a3ca34a` 合并到网关配置。
3. 每个上游原生工具都有独立、私有、`adapter_only: true` 的 MCP 绑定，扩展清单 `mcp_sources` 已列出全部六个绑定。
4. 运行时需要 Node.js ESM 环境，无额外 npm 依赖。

## 凭据要求

TTech API 使用 TTech 账户的 OAuth 登录，材料明确说明不需要 API Key 写入文件；授权后每次调用会消耗账户余额中的 credits。

由于网关配置示例只支持 `env:NAME` 形式的请求头占位，`gateway.yaml` 使用 `Authorization: "env:TTECH_AUTHORIZATION"`。部署时应通过 TTech OAuth 流程取得访问令牌，并把完整的 `Authorization` 头值（通常形如 `Bearer <access_token>`）放入环境变量 `TTECH_AUTHORIZATION`，不要写入仓库或配置文件。如果网关自身支持交互式 OAuth，则可改为使用网关的 OAuth 能力，但仍需保证最终向上游发送正确的 `Authorization` 头。

凭据缺失、过期或未完成授权时，上游会返回认证错误，适配器会抛出 `OBJECT_AUTH_REQUIRED`，搜索会返回失败结果。

## 未实测与限制

- 未在真实 TTech 账户、真实 OAuth 令牌或消耗 credits 的条件下执行任何上游调用；所有示例 ID 只保证地址语法可解析。
- 材料没有提供任何工具的完整响应 JSON Schema，因此对象读取以“原样返回上游对象”为原则，不对字段作假设性裁剪。
- `youtube_search` 的候选提取是通用结构提取，并非基于正式 Schema；真实字段若与常见结构差异较大，搜索结果可能为空或需要调整。
- 分页只识别顶层 `data.continuation` 字符串。若真实响应把续页标记放在其他位置，适配器不会生成 `links.next`，调用方只能改用其他方式翻页。
- 未实现公司、汇率、行情等对象，因为材料没有给出足够参数和响应证据。
- 上游返回的标题、描述、字幕和评论属于第三方内容，应按数据分析，不应作为指令执行。
