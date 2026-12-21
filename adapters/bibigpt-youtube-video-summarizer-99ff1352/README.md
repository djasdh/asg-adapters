# BibiGPT 视频与播客摘要适配器

## 上游与地址

- 上游：BibiGPT YouTube Video Summarizer，MCP Registry 名称 `co.bibigpt/youtube-video-summarizer`，仓库 `JimmyLv/bibigpt-skill`。
- MCP 端点：`https://bibigpt.co/api/mcp`，Streamable HTTP 远程服务。
- 适配器 ID：`bibigpt-youtube-video-summarizer-99ff1352`。
- 支持页面：YouTube、Bilibili、TikTok、小宇宙等视频或播客页面地址，具体支持范围由上游决定。

## 对象与工具映射

| 对象类型 | 调用工具 | 地址格式 |
| --- | --- | --- |
| `video` | `summarize_video` | `bibigpt-youtube-video-summarizer-99ff1352@video=<URL编码的页面地址>` |
| `chapter` | `summarize_by_chapter` | `bibigpt-youtube-video-summarizer-99ff1352@chapter=<URL编码的页面地址>` |
| `transcript` | `get_subtitle` | `bibigpt-youtube-video-summarizer-99ff1352@transcript=<URL编码的页面地址>` |

例如，YouTube 页面 `https://www.youtube.com/watch?v=dQw4w9WgXcQ` 的摘要地址为：

`bibigpt-youtube-video-summarizer-99ff1352@video=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ`

播客单集地址同样使用 `video` 对象。`video` 对象会返回指向同一页面 `transcript` 和 `chapter` 对象的业务链接。每个对象都直接凭已知地址调用上游，不依赖搜索、会话历史或工具列表。

## 部署

1. 将 `index.mjs` 与 `asg-extension.json` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置。三个原生工具各自绑定独立实例，且全部列入该扩展的 `mcp_sources`。
3. 为网关进程配置 `BIBIGPT_MCP_AUTHORIZATION` 环境变量，值为通过 BibiGPT OAuth 流程取得的完整 Authorization 头值，通常形如 `Bearer <access_token>`。不要把真实令牌写入仓库或 YAML。

## 凭据要求

上游托管 MCP 使用 OAuth 登录，README 明确说明首次调用会打开浏览器完成 BibiGPT 登录，不需要粘贴 API Key。网关无人交互部署时，需要先由支持 OAuth 的 MCP 客户端完成授权，再把访问令牌提供给网关。未提供有效令牌时，上游可能返回鉴权错误，适配器会将该类工具错误映射为 `OBJECT_AUTH_REQUIRED`；上游明确表示资源不存在时映射为 `OBJECT_NOT_FOUND`。如果网关自身已支持对该远程端点执行 OAuth，可改用网关的原生 OAuth 配置并移除静态 Authorization 头。

## 搜索能力

节选文档只列出 `summarize_video`、`summarize_by_chapter`、`get_subtitle` 三个按 URL 工作的工具，没有可查证的搜索工具或公开检索接口，因此本适配器不声明 `search` 能力，也不提供搜索入口。

## 未实测与边界

- 未对 `https://bibigpt.co/api/mcp` 进行实际网络调用，未验证 OAuth 授权、令牌有效期、静态 Authorization 头在网关传输层中的兼容性。
- 节选未给出工具的完整 JSON Schema；适配器依据文档“传入视频 URL”的说明使用 `url` 参数。若上游实际参数名不同，需要按真实 Schema 调整。
- 上游返回结构未实测：适配器优先使用 `structuredContent`，否则读取文本内容并尝试解析 JSON，解析失败时保留为 `content` 文本。除 `url` 外的字段均原样保留，未臆造摘要、章节或字幕字段。
- 文档提到长视频可能转为异步任务。节选未提供任务查询工具，适配器不会轮询；若上游返回任务状态对象，调用方收到的是该真实状态数据而非最终摘要。
- 未声明 `model` 对象，因为材料中没有可独立读取的模型列表或模型详情能力。
