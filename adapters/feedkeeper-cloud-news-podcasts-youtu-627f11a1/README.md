# FeedKeeper Cloud 适配器说明

## 身份与范围

- 平台：FeedKeeper Cloud（远端 MCP 服务 `https://feedkeeper.cloud/mcp`，上游仓库 `visualfusion/feedkeeper`，注册版本 `1.12.12-registry.1`）。
- 适配器 ID：`feedkeeper-cloud-news-podcasts-youtu-627f11a1`。manifest 的 `id`、引用前缀和 `gateway.yaml` 的 `extensions` 键均使用该 ID；平台身份与适配器身份分开。
- 适配器只通过 `ctx.mcp.call` 只读调用上游。没有本地进程、没有额外依赖，也不调用上游的写工具。
- FeedKeeper 的数据属于特定账户。所有对象和搜索都需要该账户的 Bearer Personal Access Token；没有找到无需凭据即可读取的公开业务对象示例。

## 业务输入与输出

### 对象 `rss-feed`

- 输入地址：`feedkeeper-cloud-news-podcasts-youtu-627f11a1@rss-feed=<feedId>`，`feedId` 为正整数。
- 上游读取：`get_feed`，参数 `{ feedId }`。
- 输出：`{ type: "rss-feed", data }`。`data` 是上游返回的订阅源记录，包含标题、URL、站点信息、未读数、最近轮询状态等（保留上游字段，不伪造）。
- 验证：上游返回对象必须带有与请求一致的 `id`，否则按 `OBJECT_NOT_FOUND` 处理。

### 对象 `news`

- 输入地址：`feedkeeper-cloud-news-podcasts-youtu-627f11a1@news=<itemId>`，`itemId` 为正整数。
- 上游读取：`get_item`，参数 `{ itemId }`。
- 输出：`{ type: "news", data, links? }`。`data` 是上游条目记录。
- 分类规则：如果条目没有被识别为音频播客，则作为 `news` 返回；若识别为音频播客则返回 `OBJECT_NOT_FOUND`，提示改用 `podcast` 地址。
- 关联对象：如果条目中存在 `feed_id`、`feedId`、`subscriptionId` 或 `subscription_id`，返回 `links.feed`，指向对应的 `rss-feed` 引用；不预取订阅源。

### 对象 `podcast`

- 输入地址：`feedkeeper-cloud-news-podcasts-youtu-627f11a1@podcast=<itemId>`，`itemId` 为正整数。
- 上游读取：`get_item`，参数 `{ itemId }`。
- 输出：`{ type: "podcast", data, links? }`。
- 分类规则：条目带有音频媒体特征时作为 `podcast` 返回；没有音频特征时返回 `OBJECT_NOT_FOUND`，提示改用 `news` 地址。
- 关联对象：同样在存在订阅源 ID 时返回 `links.feed`。

### 业务搜索

- 搜索运行时身份：`engine.id = "gateway.search:feedkeeper"`、`engine.group = "gateway.search"`、`engine.name = "feedkeeper"`；manifest 的 `search_engines[0].id` 与导出的 `engine.id` 一致。
- 输入：`query`（必填字符串，最长 200 字符）；`options.recallLimit`（1–50，默认 20）；`options.signal`（由调用框架传入，当前实现未额外透传给上游）。
- 上游调用：
  - `get_new_items`，参数 `{ search: query, limit, includeContent: false, snippetChars: 200 }`。该工具在证据中明确支持按标题或摘要匹配，但只返回未读条目。
  - `list_feeds`，参数 `{}`，在适配器内按查询词匹配订阅源的标题、标签、URL、站点和描述。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，最多 `recallLimit` 条，`text` 为单行文本。
- 引用生成：订阅源候选使用 `@rss-feed=<id>`；音频条目使用 `@podcast=<id>`；其余条目使用 `@news=<id>`。
- 失败：返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把错误文本当作搜索结果。

## 上游工具及绑定

| 私有源名 | 上游工具 | 用途 | 只读 |
| --- | --- | --- | --- |
| `feedkeeper_list_feeds` | `list_feeds` | 搜索时列出当前账户的订阅源并做本地关键词匹配 | 是 |
| `feedkeeper_get_feed` | `get_feed` | 按 `feedId` 读取 `rss-feed` 对象 | 是 |
| `feedkeeper_get_item` | `get_item` | 按 `itemId` 读取 `news` 或 `podcast` 对象 | 是 |
| `feedkeeper_get_new_items` | `get_new_items` | 搜索未读文章候选 | 是 |

每个原生工具在 `gateway.yaml` 中单独绑定一个实例，全部列在 `extensions.feedkeeper-cloud-news-podcasts-youtu-627f11a1.mcp_sources` 下。

## 必要的中间转换

- 地址解析：按 `^(rss-feed|news|podcast)=(\d+)$` 解析类型和正整数 ID；非法格式抛 `OBJECT_INVALID_REF`。
- 响应解析：优先读取 MCP 结果的 `structuredContent`；没有时解析 `content[0].text` 中的 JSON；`isError` 为真时按错误处理，不当作对象。
- 错误映射：上游错误文本包含 `item_not_found`、`feed_not_found` 或 `not_found` 时映射为 `OBJECT_NOT_FOUND`；包含 `401`、`403`、`unauthorized`、`forbidden`、`token`、`bearer` 等鉴权特征时映射为 `OBJECT_AUTH_REQUIRED`；其余映射为 `OBJECT_UPSTREAM_ERROR`。
- 对象一致性检查：确认上游返回对象的 ID 与请求 ID 一致，避免把其它对象当成目标对象。
- 音频分类：综合检查 `enclosure_type`/`enclosureType`/`media.type`/`mediaType`、`enclosure_url`/`enclosureUrl`/`media.url` 的音频扩展名，以及 `kind`/`type`/`feed_kind`/`feedKind`/`subscription_kind`/`subscriptionKind`/内嵌 `feed` 的音频或播客标记。识别为音频才归入 `podcast`，否则归入 `news`。
- 关联链接：仅从条目自身已有的订阅源 ID 生成 `links.feed`，不额外调用 `get_feed`。
- 内容读取：`get_item` 可能按 40,000 字符分块并带有修订令牌；当前适配器原样返回上游首段响应，不在适配器内进行分页或合并。

## 部署与凭据

- `gateway.yaml` 直接连接远端 Streamable HTTP MCP：`https://feedkeeper.cloud/mcp`，超时 30 秒。
- 需要在环境中设置 `FEEDKEEPER_AUTHORIZATION`，值为完整的 HTTP Authorization 头，例如 `Bearer fk_...`。这里只说明格式，不包含任何实际凭据。
- 该令牌是 FeedKeeper 账户的 Personal Access Token。只读适配器使用 `read` 权限即可；账号需要允许 MCP 访问，否则上游会返回拒绝访问错误。
- 令牌所属用户只能读取自己的订阅源和条目；多人账户需要各自提供令牌。若使用自建 FeedKeeper 实例，应把 `gateway.yaml` 中的 URL 改为对应实例的 `/mcp` 地址。
- 适配器不保存、不打印令牌，也不把令牌写入对象数据。

## 未实测情况

- 任务材料未提供可用凭据，因此没有对 `https://feedkeeper.cloud/mcp` 进行真实联网调用；所有接口行为均依据提供的源码和工具 Schema 证据实现。
- 三个对象示例中的 `=1` 只是格式占位 ID，不代表任何账户中一定存在该记录。由于这是个人账户数据且必须登录，无法给出无需凭据即可读取的真实对象示例；实际使用时必须把示例替换为搜索返回或 `links.feed` 给出的真实 ID。
- 证据中的 `search_items` 工具定义在节选末尾被截断，参数 Schema 不完整，因此没有绑定该工具；搜索能力改用 Schema 完整的 `get_new_items`，所以搜索结果只覆盖未读文章，不覆盖已读文章。
- `news` 与 `podcast` 的区分依赖上游条目中的媒体或订阅源类型字段。如果实际部署的 `get_item` 响应未携带这些字段，`podcast` 引用会被判为不存在；需要根据真实响应调整分类规则。
- 未实现条目内容分块续读、订阅源发现（`discover_feeds`）和任何写操作；这些都不在当前只读业务对象范围内。
