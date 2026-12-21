# The Veil Press 新闻与引用适配器

## 标识与上游

- 适配器 ID：`the-veil-press-breaking-news-and-des-b162da63`
- 上游注册名：`com.theveilpress.www/veilpress`
- 上游名称：The Veil Press: Breaking News and Desk
- 上游版本：2.2.1
- 上游地址：`https://www.theveilpress.com/api/mcp`
- 传输方式：Streamable HTTP
- 上游仓库：`https://github.com/jackschu88/veilpress-mcp`
- 开发者文档：`https://www.theveilpress.com/developers`

适配器 ID 与上游注册名、仓库名和地址相互独立，均按原值使用。

## 对象

### `news`

按文章 URL 或 slug 定位一篇 Breaking News 或 Desk 文章，直接冷启动调用上游 `get_story`。

引用格式：

`the-veil-press-breaking-news-and-des-b162da63@news=<经 URL 编码的文章 URL 或 slug>`

文章对象保留上游返回的正文、来源、URL、`cite_as` 等字段。若文章包含 `cite_as`，会附带指向 `citation` 对象的业务关联。

示例：

`the-veil-press-breaking-news-and-des-b162da63@news=https%3A%2F%2Fwww.theveilpress.com%2Fdesk%2Fwhat-is-the-city-of-london-corporation%2F`

### `citation`

按同一篇文章的 URL 或 slug 定位其引用信息。适配器读取文章并提取上游的 `cite_as`，返回 `{ "cite_as": "..." }`，并关联回对应的 `news` 对象。

引用格式：

`the-veil-press-breaking-news-and-des-b162da63@citation=<经 URL 编码的文章 URL 或 slug>`

示例：

`the-veil-press-breaking-news-and-des-b162da63@citation=https%3A%2F%2Fwww.theveilpress.com%2Fdesk%2Fwhat-is-the-city-of-london-corporation%2F`

## 搜索

搜索入口 ID 为 `gateway.search:the-veil-press-breaking-news-and-des-b162da63`。实现调用上游 `search_stories`，只传入 `query` 和限制在 1–25 的 `limit`，默认 8。每条结果转换为 `news` 引用，文本为单行 `cite_as` 与 `snippet` 的组合。

不支持的检索条件不会伪造或静默改变语义；当前只公开关键词搜索能力。

## 调用链

- `resolve` 读取 `news` 或 `citation`：调用 `ctx.mcp.call('veilpress_get_story', { slug: <URL 或 slug> })`
- `engine.search`：调用 `ctx.mcp.call('veilpress_search_stories', { query, limit })`

只调用只读上游工具，不调用写操作。ID 解码、`get_story` 参数转换、结果数组提取、引用生成和错误转换均封装在适配器内部。

## 部署

`gateway.yaml` 使用远端 HTTP MCP 源，无需本地安装或 `npx`。两个原生工具分别绑定为独立源：

- `veilpress_search_stories` → 上游 `search_stories`
- `veilpress_get_story` → 上游 `get_story`

两项均配置为 `adapter_only`，并注册到该扩展的 `mcp_sources`。

## 凭据要求

按上游公开文档，该端点免费、只读且不需要 API Key、账号或登录。`gateway.yaml` 因此未配置认证头，也不包含任何实际凭据。若上游未来调整访问策略，需在网关侧通过环境变量占位配置认证信息，不应在适配器或配置中写入明文凭据。

## 未实测说明

本适配器依据上游公开 README、注册信息和服务元数据编写，未在当前环境向真实端点发起网络请求，也未验证实际响应结构、错误文本或限流行为。

实现中的已知假设：

- MCP 工具结果通过 `structuredContent` 返回，或在文本内容中返回可解析的 JSON。
- `get_story` 接受文章完整 URL 或 slug。
- 文章对象包含 `url` 或 `slug`，引用对象依赖上游返回的 `cite_as`。
- 搜索响应为数组，或数组位于 `results`、`stories`、`items`、`matches`、`data`、`result` 等包装字段中；具体以首次真实调用结果为准。

若实际字段与上述假设不同，需要在实测后调整解析逻辑。
