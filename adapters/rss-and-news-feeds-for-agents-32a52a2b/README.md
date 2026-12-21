# RSS 与新闻订阅源适配器

## 上游

- 适配器 ID：`rss-and-news-feeds-for-agents-32a52a2b`
- 上游服务：RSS and news feeds for agents（注册表 ID `io.github.ux-xd/rss-feed`，仓库 `ux-xd/rss-feed-mcp`）
- 远端地址：`https://rssfeedmcp.dev/mcp`，Streamable HTTP MCP
- 凭据要求：无。公开只读服务，不需要 API Key 或账户；`gateway.yaml` 未配置任何认证头或环境变量。
- 原生工具：`feed_items`、`feed_find`、`news_search`。适配器只调用这三个只读工具。

## 对象与地址

适配器 ID 与上游平台身份分开：地址命名空间是 `rss-and-news-feeds-for-agents-32a52a2b@`，上游工具通过网关源名 `rss_feed_items`、`rss_feed_find`、`rss_news_search` 调用。

### `feed`

- 格式：`rss-and-news-feeds-for-agents-32a52a2b@feed=<encodeURIComponent(站点或 Feed URL)>`
- 示例：`rss-and-news-feeds-for-agents-32a52a2b@feed=https%3A%2F%2Fgithub.blog`
- 调用 `feed_items`，固定 `limit=20`、`max_chars=30000`，并传入必需的 `task_context`。
- `data.items` 内嵌上游归一化后的条目，不把文章单独声明为对象；原始返回字段一并保留在 `data` 中。
- `links.discovery` 指向同一站点的 `rss-feed` 发现结果。

### `rss-feed`

- 格式：`rss-and-news-feeds-for-agents-32a52a2b@rss-feed=<encodeURIComponent(站点 URL)>`
- 示例：`rss-and-news-feeds-for-agents-32a52a2b@rss-feed=https%3A%2F%2Fgithub.blog`
- 调用 `feed_find`，传入 `url` 与必需的 `task_context`。
- `data.feeds` 内嵌发现的订阅源列表，同时保留上游返回的尝试路径等信息。
- `links.latest` 指回该站点的 `feed` 对象。

### `news`

- 主题格式：`rss-and-news-feeds-for-agents-32a52a2b@news=<encodeURIComponent(主题)>`
- 主题示例：`rss-and-news-feeds-for-agents-32a52a2b@news=OpenAI`
- 单条格式：`rss-and-news-feeds-for-agents-32a52a2b@news=<encodeURIComponent(主题)>&url=<encodeURIComponent(报道 URL)>`
- 主题地址调用 `news_search`，`data.items` 内嵌该主题的融合新闻列表。
- 单条地址会重新执行同一主题的 `news_search`，按真实结果中的 `url` 及 `also_on` 变体 URL 匹配报道；命中后 `data` 为该报道的字段，`links.topic` 指回主题地址。
- 单条引用只在搜索结果返回真实 HTTP(S) URL 时生成，不伪造文章 URL。新闻结果随时间变化，旧 URL 可能不再出现在当前结果中，此时返回 `OBJECT_NOT_FOUND`。
- 已知引用可直接 `resolve`，不依赖之前的搜索、工具列表或会话。

## 搜索能力

- 清单声明 `provides: ["search"]`，引擎 ID 为 `gateway.search:rss-and-news-feeds-for-agents-32a52a2b`。
- 引擎调用 `news_search`，对 `query` 去除多余空白，最多向网关返回 20 条结果。
- 每条结果引用形如 `rss-and-news-feeds-for-agents-32a52a2b@news=<主题>&url=<真实报道 URL>`，`text` 为单行的标题、发布者、时间和摘要组合。
- 上游失败时返回 `{ok:false, latencyMs, error}`，错误类型为 `api`、`auth` 或 `invalid`。

## 部署

- 交付文件：`asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md`。
- `gateway.yaml` 在 `search.sources` 下为三个原生工具分别绑定一个远端 MCP 实例，并把三个源名加入扩展的 `mcp_sources`。
- 上游是远端 Streamable HTTP 服务，不需要本地 npm 包、`npx` 或本地进程。
- 不需要任何凭据。若部署环境要求额外的出站代理或请求头，只能在 `gateway.yaml` 中用 `env:NAME` 占位，不要把实际密钥写入文件。

## 未实测与边界

- 本次交付未联网实测上游的实时可用性、限流或响应变化。
- `feed_items` 的输入 Schema 在材料中有明确文档；`feed_find` 与 `news_search` 的完整输入 Schema 未出现在节选中。适配器按工具说明使用 `url`、`query`、`limit` 与必需的 `task_context` 调用；若 `news_search` 拒绝 `limit` 参数，会自动去掉 `limit` 重试一次。
- 结果数组按上游说明及常见返回位置做兼容读取，优先读取 `items`、`results`、`stories`、`feeds`，并保留原始字段；若上游实际字段名或参数名不同，需要按正式文档调整。
- 上游不提供文章全文抓取、订阅管理、已读状态或推送；适配器同样不提供这些能力。
- 给定证据中没有商品相关的工具或数据，因此未声明 `product` 对象，也未实现对应地址。
