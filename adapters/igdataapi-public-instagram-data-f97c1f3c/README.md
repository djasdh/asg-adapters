# igdataapi：Instagram 公开数据适配器

## 概览

- 平台：Instagram（公开内容，只读）。
- 适配器 ID：`igdataapi-public-instagram-data-f97c1f3c`。
- 上游项目：`igdataapi/igdataapi`，官方 MCP 注册表名称 `com.igdataapi/igdataapi`。
- 上游 MCP 地址：`https://api.igdataapi.com/mcp`（Streamable HTTP）。
- 上游文档：<https://igdataapi.com/docs>，接口说明：<https://api.igdataapi.com/openapi.yaml>。
- 数据范围：上游只读取未登录访客在 instagram.com 可见的公开账号、帖子、Reel 和评论；不需要 Instagram 账号、登录或 Cookie。
- 本适配器不提供搜索：上游文档明确说明不支持搜索、话题标签页、粉丝/关注列表、故事、精选和私密账号帖子，因此 `provides` 为空，也没有 search engine。

## 对象与地址

对象地址格式为 `适配器ID@类型=值`，网关分发后由 `resolve` 接收 `类型=值`。

| 类型 | 地址 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `profile` | `igdataapi-public-instagram-data-f97c1f3c@profile=<username>` | `get_user` | 以用户名读取公开账号资料，返回资料中必须包含匹配的用户名。 |
| `post` | `igdataapi-public-instagram-data-f97c1f3c@post=<shortcode>` | `get_post` | 读取非短视频的公开帖子；若返回记录具有视频特征，则以 `OBJECT_TYPE_MISMATCH` 拒绝，并提示改用 `short-video`。 |
| `short-video` | `igdataapi-public-instagram-data-f97c1f3c@short-video=<shortcode>` | `get_post` | 读取公开短视频或 Reel；只有视频特征判定为真时才返回。 |
| `comment` | `igdataapi-public-instagram-data-f97c1f3c@comment=<shortcode>/<comment_id>` | `get_post_comments` | 从父帖最新评论开始分页查找指定评论 ID；最多读取 12 页。 |

实现细节：

- `post` 与 `short-video` 都通过 `get_post` 按 shortcode 冷启动读取，并校验响应中的 `shortcode`、`code`、`id` 或 `pk` 与请求一致。
- 视频判定会检查 `is_video`、`video_url`/`video_versions` 等字段，以及 `media_type`、`type`、`product_type`、`__typename` 等字段中的 `video`、`reel`、`clip` 特征，并兼容 Instagram 数值类型 `2` 表示视频的约定。这是启发式判断，未对线上真实响应做全覆盖实测。
- `comment` 每次从第一页开始读取；找到目标评论即返回。如果上游没有下一页，返回 `OBJECT_NOT_FOUND`；如果已读取 12 页仍有下一页但未找到，返回 `OBJECT_SCAN_LIMIT`，避免继续消耗调用额度。该上限意味着更早的评论可能无法通过此地址取到。
- 返回数据保持上游业务记录，不把工具错误包装成对象。资料、帖子或评论不存在时映射为 `OBJECT_NOT_FOUND`；鉴权失败映射为 `OBJECT_AUTH_REQUIRED`；额度不足映射为 `OBJECT_QUOTA_EXCEEDED`；其他上游或解析问题使用 `UPSTREAM_ERROR`、`UPSTREAM_INVALID`。
- 仅在记录中能识别出作者用户名时，才添加 `links.profile`，指向同一适配器的 `profile` 对象；没有猜测或伪造关联。

## 部署

本目录需要以下文件：

- `asg-extension.json`：适配器 manifest。
- `index.mjs`：单文件 ESM 入口，仅导出 `resolve`，无第三方依赖。
- `gateway.yaml`：三个上游工具的 MCP 源绑定，以及适配器的 `mcp_sources` 列表。
- `README.md`：本说明。

运行时要求：

- 在网关运行环境中设置环境变量 `IGDATAAPI_API_KEY`，值为有效的 igdataapi API key。仓库和配置中不包含真实凭据。
- `gateway.yaml` 通过请求头 `x-api-key: env:IGDATAAPI_API_KEY` 调用托管 MCP；需要网关支持 `env:` 占位符解析。
- 上游托管 MCP 支持 OAuth 或 `x-api-key`。本适配器的网关配置只走 API key 路径，不实现交互式 OAuth；如果部署环境只能使用 OAuth，需要由平台在传输层提供凭据，或改用其他支持 OAuth 的网关配置。
- 上游文档说明每次调用消耗 20 credits；空结果和失败请求免费。文档另称提供 1000 个免费 credits（约 50 次调用），价格与额度可能变化，以官网为准。解析一条 `comment` 可能产生多次调用，额度消耗高于单次读取。

## 未实测情况与假设

本适配器仅依据提供的上游 MCP 注册信息和 README 编写，未在真实 `https://api.igdataapi.com/mcp` 上执行过调用，也未持有或测试真实 API key。以下内容需要在有凭据的环境中复核：

1. 给定材料列出了工具名 `get_user`、`get_post`、`get_post_comments`，但没有包含各工具的完整 JSON Schema。实现按 REST 路径和文档命名假设入参为 `get_user({username})`、`get_post({shortcode})`、`get_post_comments({shortcode, cursor?})`。如果线上 MCP 工具使用不同字段名，需要调整 `index.mjs` 中对应的调用参数。
2. 响应解析兼容 MCP `structuredContent`、文本 JSON 以及常见的 `{data: ...}`、`{post: ...}`、`{comments: ...}` 包装，但未验证上游实际字段形状。
3. `post` 与 `short-video` 的区分、`next_cursor` 的读取位置以及评论分页行为均为基于文档的实现假设。
4. 示例地址用于展示格式：`profile=natgeo` 是公开账号示例；其他 shortcode、评论 ID 未在线逐一验证其当前是否存在，也不保证评论 ID 示例真实存在。
5. 未实测 API key 缺失、额度不足、上游超时、限流和错误消息文本的实际表现，因此错误码映射可能与线上消息存在差异。

所有调用均为只读查询，不调用任何写操作，也不依赖之前的搜索、工具列表、会话或对话状态。
