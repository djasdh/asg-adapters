# Apple App Store & Podcast Reviews 适配器

## 上游
- 注册表 ID：`io.github.popzigo-droid/apple-appstore-podcast-reviews-mcp`
- 仓库：`https://github.com/popzigo-droid/apify-mcp-servers-pack`
- 修订：`fa3673f3f208515e942fd1b7fd5b8da1508c4a86`
- Streamable HTTP 端点：`https://emavema--apple-appstore-podcast-reviews-mcp.apify.actor/mcp`

## 部署
- 通过 `gateway.yaml` 以远端 streamable HTTP 方式部署，无需 `npx` 或本地进程。
- 适配器 ID：`apple-app-store-podcast-reviews-cd0ef849`
- 所有上游工具绑定均标记为 `adapter_only`，不单独暴露给用户。

## 凭据要求
- 上游要求 Apify Bearer Token，配置中使用占位符 `Authorization: "env:APIFY_TOKEN"`。
- 部署前需设置环境变量 `APIFY_TOKEN`，不要写入真实凭据。
- 未提供或凭据无效时，上游会返回 401/403；适配器会抛出 `OBJECT_AUTH_REQUIRED`。

## 对象与地址
- `apple-app-store-podcast-reviews-cd0ef849@store=<appId>`：App Store 应用条目，例如 `store=389801252`。
- `apple-app-store-podcast-reviews-cd0ef849@podcast=<podcastId>`：Apple Podcasts 节目元数据，例如 `podcast=1200361736`。
- `apple-app-store-podcast-reviews-cd0ef849@review=<appId>:<reviewId>`：App Store 单条评论。
- `apple-app-store-podcast-reviews-cd0ef849@review=podcast:<podcastId>:<reviewId>`：播客单条评论。

## 能力范围
- 仅实现只读读取能力，不调用任何写操作。
- 未提供搜索能力：材料中只有服务描述与对象类别，没有可验证的搜索工具或入参/出参 Schema，因此 `provides` 为空。

## 未实测情况
- 给定材料仅包含 MCP 服务注册信息、端点与描述，未包含上游 `tools/list`、工具入参 Schema 或真实响应样例。
- `gateway.yaml` 中绑定的工具名 `get_app_details`、`get_app_reviews`、`get_podcast_details`、`get_podcast_reviews` 是依据服务描述作出的最小假设，尚未对真实服务联调；若上游实际工具名不同，需调整 `tool` 字段。
- `index.mjs` 对 `structuredContent` 与文本 JSON 均进行解析，并兼容 `data/result/app/podcast/reviews/items` 等常见容器字段，但真实字段名和错误文案未经验证。
- `review` 示例中的 `reviewId` 仅展示地址格式，尚未确认该评论当前存在；实际使用时应以上游评论列表返回的 ID 为准，找不到时返回 `OBJECT_NOT_FOUND`。

## 错误码
- `OBJECT_INVALID_REF`：地址格式不符合上述规则。
- `OBJECT_NOT_FOUND`：上游未返回目标对象，或评论列表中无匹配项。
- `OBJECT_AUTH_REQUIRED`：上游要求或拒绝凭据。
