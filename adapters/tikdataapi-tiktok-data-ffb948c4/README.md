# TikTok 公开数据适配器（tikdataapi）

## 上游

- 适配器 ID：`tikdataapi-tiktok-data-ffb948c4`
- 上游：`tikdataapi/tikdataapi`，注册表名称 `com.tikdataapi/tikdataapi`
- 上游仓库：https://github.com/tikdataapi/tikdataapi
- MCP 地址：`https://api.tikdataapi.com/mcp`（Streamable HTTP）
- 文档：https://tikdataapi.com/docs/mcp

上游提供公开 TikTok 用户、视频、评论/回复、话题标签、音乐、直播、趋势与搜索等只读数据，不调用任何写接口。`tikdataapi` 与 TikTok/ByteDance 无关联。

## 部署与凭据

- 本适配器通过网关远程调用上游 MCP，不启动本地进程。
- 网关需要环境变量 `TIKDATAAPI_KEY`，以 `x-api-key` 请求头传给上游。不要把真实密钥写入仓库或 YAML。
- 上游也支持 OAuth，但当前 `gateway.yaml` 只配置静态 API Key；未配置 OAuth。
- 读取 TikTok 公开数据不需要 TikTok 登录；调用 tikdataapi 仍需要有效 API Key 和可用额度。
- 上游说明：每返回一条数据消耗 1 个积分，空结果和错误不扣费；注册提供 1000 免费积分，之后为预付费积分包。

## 对象与地址

- 用户资料：`tikdataapi-tiktok-data-ffb948c4@profile=tiktok`
  - 也接受带 `@` 的用户名和 `https://www.tiktok.com/@用户名` 形式。
  - 调用 `get_user`，参数为 `user`。
- 视频：`tikdataapi-tiktok-data-ffb948c4@video=6718335390845095173`
  - 示例 ID 来自 TikTok oEmbed 文档中常见的公开视频。
  - 也接受 `https://www.tiktok.com/@账号/video/视频ID` 形式。
  - 调用 `get_video`，参数为 `video`。若上游返回作者用户名，会附带可解析的 `author` 链接。
- 话题标签：`tikdataapi-tiktok-data-ffb948c4@hashtag=fyp`
  - 也接受 `#标签` 和 `https://www.tiktok.com/tag/标签` 形式。
  - 调用 `get_hashtag`，参数为 `hashtag`。
- 评论：`tikdataapi-tiktok-data-ffb948c4@comment=6718335390845095173#1`
  - 上游没有按评论 ID 单独查询的工具，因此评论地址使用“视频 ID + 按 `get_comments` 返回顺序的 1 起始位置”。
  - 适配器内部调用 `get_comments`，参数为 `video`、`count=20` 和可选的 `cursor`，最多翻 10 页、检查前 200 条评论。
  - 这是位置定位而不是上游评论 ID；新增评论或排序变化可能使同一地址指向不同评论。超出前 200 条返回 `OBJECT_NOT_FOUND`。
  - 读取评论可能因分页消耗多个条目的额度。

## 搜索

提供搜索能力 `gateway.search:tikdataapi-tiktok-data-ffb948c4`，调用 `search_videos`，参数为 `query` 与 `count`，最多请求 20 条，返回单行摘要和可直接解析的 `video` 引用。示例查询：`street food`、`猫`。失败的搜索返回 `ok:false`，不会伪造结果。

## 错误与限制

- 未登录、Key 无效、额度不足等上游错误会映射为 `OBJECT_AUTH_REQUIRED`；明确未找到映射为 `OBJECT_NOT_FOUND`；其他上游错误抛出 `UPSTREAM_ERROR`。
- 工具错误不会被当作业务对象返回。无法解析的地址抛出 `OBJECT_INVALID_REF`。
- 不支持短链 `vm.tiktok.com`、`vt.tiktok.com` 的跳转解析；请直接使用数字视频 ID 或标准视频 URL。
- 评论位置、用户主页链接仅作定位与导航用途，不代表完整关系图或分页集合。
- 适配器只调用以下已验证存在于上游文档工具列表中的工具：`get_user`、`get_video`、`get_hashtag`、`get_comments`、`search_videos`。

## 未实测说明

本适配器在无 `TIKDATAAPI_KEY`、无网络调用的环境中编写，尚未对真实上游执行联调。工具名依据上游 README 的工具列表；参数名依据其 REST/SDK 文档中的路径与查询参数推断（如 `user`、`video`、`hashtag`、`query`、`count`、`cursor`）。示例视频 `6718335390845095173`、用户 `tiktok`、标签 `fyp` 及评论位置 `#1` 的当前可读性、准确参数名、响应包裹形式与额度扣费行为均未实测；上线前应配置测试 Key 并逐项验证。
