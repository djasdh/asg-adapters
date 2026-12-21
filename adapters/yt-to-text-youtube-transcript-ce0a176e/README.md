# YT to Text YouTube 字幕与列表适配器

## 上游与地址

- 上游：`Nuco1231231321/yttotext-mcp`（YT to Text — YouTube Transcript MCP），版本 `1.0.1`
- 上游仓库：https://github.com/Nuco1231231321/yttotext-mcp
- 上游端点：`https://yttotext.com/api/mcp`（远端 Streamable HTTP，MCP 协议 `2025-03-26`）
- 平台身份：YouTube；适配器身份：`yt-to-text-youtube-transcript-ce0a176e`。平台与适配器 ID 分开，不把平台名当作适配器名。
- 说明页：https://yttotext.com/youtube-transcript-mcp

## 对象与引用

- `transcript`：读取单个 YouTube 视频的字幕。
  - 引用格式：`yt-to-text-youtube-transcript-ce0a176e@transcript=<11位视频ID或YouTube视频URL>`
  - 实际示例：`yt-to-text-youtube-transcript-ce0a176e@transcript=dQw4w9WgXcQ`
  - 实现将 ID 归一化为 `https://www.youtube.com/watch?v=<id>`，调用上游 `get_transcript`，并传入 `maxChars: 60000`（上游上限）。字幕超长时上游可能仍只返回单页内容。
- `listing`：读取播放列表、频道或 `@handle` 的公开视频列表；上游只有列表工具，没有独立的频道或播放列表元数据对象，因此统一为一个可独立寻址的对象。
  - 引用格式：`yt-to-text-youtube-transcript-ce0a176e@listing=<@handle|频道URL|播放列表URL>`
  - 实际示例：`yt-to-text-youtube-transcript-ce0a176e@listing=@YouTube`
  - 返回的 `data.source` 是归一化输入；`data.items` 是 `{ ref, text }` 引用记录数组，`ref` 指向本适配器的 `transcript` 对象。无法从行内识别出视频 ID 或视频 URL 的行不会生成引用；若上游返回了非空列表但没有任何可解析的视频引用，则报错而不是伪造引用。
  - 没有实现翻页链接：已知文档只说明每次调用返回 1–50 个公开视频，未给出可核实的翻页参数或响应字段。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入网关扩展目录（入口为 `index.mjs`）。
2. 将 `gateway.yaml` 中的 `search.sources` 两个实例及 `extensions` 片段合并进网关配置。两个原生工具分别绑定独立实例：
   - `yttotext_get_transcript` → 上游工具 `get_transcript`
   - `yttotext_list_playlist_videos` → 上游工具 `list_playlist_videos`
3. 设置环境变量 `YTTOTEXT_AUTHORIZATION`，值为完整请求头内容，包括 `Bearer ` 前缀，例如 `Bearer ytt_live_...`（这里不提供实际凭据，也不要提交到仓库）。
4. 适配器只提供对象读取，没有声明 `search` 能力，`provides` 为空。

## 凭据要求

- 在 https://yttotext.com/developers 登录并生成 `ytt_live_...` API 令牌。
- 上游文档明确说明：未认证的 `initialize`、`ping`、`tools/list` 可以返回 200，但所有 `tools/call` 都严格需要有效 Bearer 令牌，否则返回 `401 INVALID_API_TOKEN`。
- 因此本适配器的所有对象读取都需要登录态 API 令牌；没有无凭据即可成功读取数据的实际示例。
- 令牌缺失或无效时，适配器抛出 `OBJECT_AUTH_REQUIRED`；视频无字幕或上游明确找不到对象时，抛出 `OBJECT_NOT_FOUND`。

## 未实测情况

- 本次交付未持有 API 令牌，未对 `https://yttotext.com/api/mcp` 发起在线调用；对象读取链路未做端到端实测。
- `get_transcript` 的参数名与取值来自上游 README 的明确示例；`list_playlist_videos` 的工具名、接受的输入类型（播放列表 URL、频道 URL、`@handle`）来自 README，但节选未展示该工具的参数表，实现按同类 URL 输入使用 `url` 字段调用，实际参数名与响应结构以上游 `tools/list` 及真实调用为准。
- 响应解析兼容 MCP `structuredContent` 或 `content[0].text`（JSON 或纯文本）；未对字幕/列表的具体业务字段做超出文档的假设。

## 只读与限制

- 只读适配器，仅调用 `get_transcript` 和 `list_playlist_videos`，不调用任何写操作。
- 不执行搜索；不能搜索视频或字幕内容，只能按已知 ref 冷启动读取。
- 上游免费账户有每日 2 条字幕的测试额度，付费套餐配额见上游定价页。
- 字幕提取仅覆盖已有字幕（人工或自动生成）；无字幕返回 `NO_CAPTIONS`，适配器映射为 `OBJECT_NOT_FOUND`。
