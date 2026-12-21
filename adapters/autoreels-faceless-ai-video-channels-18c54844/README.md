# AutoReels 适配器

## 上游与地址

- 上游：`io.github.xindex2/autoreels`，AutoReels MCP。
- 远端地址：`https://autoreels.ai/mcp`，Streamable HTTP。
- 适配器 ID：`autoreels-faceless-ai-video-channels-18c54844`。
- 只使用只读工具 `list_series` 和 `list_videos`，不调用创建、暂停、恢复、支付或删除类操作。

## 对象

- `tv-show`：映射到 AutoReels 的 series，即视频系列。通过 `list_series` 返回的记录按标识定位。
- `video`：通过 `list_videos` 返回的记录按标识定位。
- `collection=series`：列出全部系列，并生成可解析的 `tv-show` 引用。
- `collection=videos`：列出全部视频，并生成可解析的 `video` 引用。

未实现 `channel` 和 `post`：上游文档将其列为平台或内容类型，但没有给出可独立读取频道、帖子对象的工具及结构，因此未猜测接口或伪造对象。

## 部署与凭据

- 使用 `gateway.yaml` 中的两个远端 MCP 源，分别绑定原生工具 `list_series`、`list_videos`。
- 所有读取都需要 AutoReels 账户。上游支持 OAuth 2.1 或 API key；本适配器仅实现 API key 的请求头方式，因为网关配置只接受环境变量占位。
- 在运行网关的环境中设置 `AUTOREELS_API_KEY`。其值必须包含认证方案，例如 `Bearer <你的 AutoReels API key>`，不要只写 key 本身。API key 可在 AutoReels 的 MCP Server 页面创建。
- README 不包含实际凭据。不要把真实密钥写入 `gateway.yaml`、代码或本文档。
- 若只具备 OAuth 登录能力而没有 API key，当前网关配置无法直接完成认证，需要宿主或网关提供 OAuth 令牌注入能力。

## 解析约定

- 对象标识取上游记录中的 `id`、`seriesId`、`series_id`、`videoId`、`video_id` 或 `uuid` 之一。
- 解析对象时会调用对应列表工具并扫描记录；不依赖之前调用、缓存或会话。
- 上游返回非法地址、认证失败、缺少记录数组、记录缺少标识或找不到对象时均抛错，不把工具错误或空壳当作业务数据。

## 未实测情况

- 未使用真实 AutoReels 账户或 API key 进行在线验证，未实际调用远端服务。
- 上游仓库仅提供说明文档，未提供本任务所需的完整输入输出 Schema。因此以下约定未实测：`list_series({})` 与 `list_videos({})` 支持无参数调用并返回完整列表、响应中的数组字段名以及记录标识字段名。
- 未验证上游列表是否分页。当前实现不传分页参数，也不生成 `next`/`prev` 链接；如果上游默认只返回第一页，则只能解析该页中的记录。
- 没有已验证的真实系列或视频 ID，因此 manifest 示例使用 `YOUR_SERIES_ID`、`YOUR_VIDEO_ID` 作为格式占位，不声称它们存在；集合地址可直接冷启动读取。
- 没有无需凭据即可成功读取的公开动态数据示例；所有已知读取工具都要求 AutoReels 账户认证。
