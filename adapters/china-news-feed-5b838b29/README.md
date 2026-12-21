# 中国新闻与平台热榜适配器

适配器 ID：`china-news-feed-5b838b29`。

本适配器只读上游 MCP 服务 **China News Feed**（仓库 `Ownly-Network/china-news-feed-mcp`，版本 1.0.1，证据版本 `fdae183c8eb32870f1da751a40ec8bff9bb5e4b7`）。上游通过 Apify actor 获取中国新闻、微博/百度/知乎等平台热榜，以及带删帖监测标记的记录。

## 上游地址与部署

- MCP 地址：`https://china-news-feed-mcp.joyd-ai-2026.workers.dev/mcp?src=ownly-network`
- 传输方式：Streamable HTTP
- `gateway.yaml` 将三个原生工具分别绑定为独立 MCP 实例：`get_china_news`、`get_hot_lists`、`get_deletions`。
- 超时设为 330 秒，覆盖上游文档所述的 300 秒 actor 请求超时。

上游同时提供 stdio 和 Docker 启动方式，但本适配器使用注册信息中给出的远端 HTTP 地址；本地部署不适用于当前网关配置。

## 凭据要求

三个已适配的工具都属于上游的完整数据工具。使用前必须在网关运行环境中配置：

```text
APIFY_TOKEN=<你的 Apify API token>
```

`gateway.yaml` 仅以 `env:APIFY_TOKEN` 引用该变量，并通过 `x-apify-token` 请求头发送给上游。不要把真实令牌写入仓库或本说明。

上游 README 说明这些工具会把 actor 行数计费到调用者自己的 Apify 账户，未配置令牌时工具会返回缺令牌错误；适配器将这类错误映射为 `OBJECT_AUTH_REQUIRED`。注册信息的请求头说明还提到 `get_sample` 可在无令牌时工作，但任务节选没有提供 `get_sample` 的输入参数和输出结构，因此本适配器没有猜测或接入该工具。换言之，当前交付中没有已验证的无凭据可读示例。

## 对象与地址

所有地址均以 `china-news-feed-5b838b29@` 开头。

### `news`

定位查询结果中的单条新闻，位置从 0 开始：

```text
china-news-feed-5b838b29@news=0
china-news-feed-5b838b29@news=0?language=zh&maxItems=20&query=经济
```

支持的可选参数：`language`（`both`/`zh`/`en`，默认 `both`）、`maxItems`（1–500，默认 50）、`query`、`sources`、`sourceTypes`。`sources` 和 `sourceTypes` 用逗号分隔；`sourceTypes` 的取值必须是上游文档列出的精确值。

上游新闻行没有稳定 ID，因此这里使用“查询条件 + 位置”作为引用。每个引用都能直接调用上游冷启动读取，但同一地址在不同时间可能对应不同新闻，位置也可能因列表更新而失效；位置超出请求的 `maxItems` 范围时直接返回 `OBJECT_NOT_FOUND`。这不是上游稳定文章 ID。

### `feed`

返回一份列表快照，支持三种列表：

```text
china-news-feed-5b838b29@feed=news?language=both&maxItems=20
china-news-feed-5b838b29@feed=hot?platforms=weibo,baidu&maxRank=20&maxItems=20&language=both
china-news-feed-5b838b29@feed=deletions?platforms=weibo,toutiao&maxItems=20
```

- `feed=news`：调用 `get_china_news`，支持 `language`、`maxItems`、`query`、`sources`、`sourceTypes`。
- `feed=hot`：调用 `get_hot_lists`，支持 `platforms`、`maxRank`（5–50，默认 50）、`maxItems`（1–500，默认 50）、`language`。支持平台：`weibo`、`baidu`、`zhihu`、`toutiao`、`bilibili`、`douyin`、`kuaishou`。
- `feed=deletions`：调用 `get_deletions`，支持 `platforms`、`maxItems`、`highRank`（3–50）。该工具按文档同时返回中英文标题。

`feed` 的 `data` 保留上游返回的 `{ count, rows, note? }` 结构。由于上游列表行没有稳定独立 ID，行内嵌在 `data.rows` 中，不生成可能失效的行引用，也不添加没有业务依据的 `links`。上游没有分页游标；只能通过 `maxItems` 控制返回行数上限。

## 搜索

提供搜索入口 `gateway.search:china-news-feed-5b838b29`，类别为 `general`，按关键词匹配新闻的中英文标题。每条结果返回一个 `news` 引用和单行文本，引用可继续用 `resolve` 读取。

需要注意：上游 `get_china_news` 的 `query` 是在 actor 获取数据后本地过滤的，不是服务端检索。为尽量提高召回，搜索每次请求 `maxItems=500`，再按 `recallLimit` 截取结果。这会带来较高的 Apify 计费风险：按上游 README，每 1000 行 8 美元，且可能在 12 月升至 15 美元；一次搜索可能计费最多 500 行。错误时会返回 `{ ok: false, latencyMs, error }`，不会把错误文本当作新闻结果。

## 未实测与限制

- 本交付未使用真实 Apify 令牌执行端到端调用，也未验证当前远端实例的实时响应；实现依据是任务给出的注册信息、README、`src/server.ts` 节选和样例输出。
- 节选中的 `src/server.ts` 在 `get_deletions` 注册处被截断；该工具的输入参数依据 README 表格实现为 `platforms`、`maxItems`、`highRank`，未传入文档未列出的 `language`。
- 所有示例地址和搜索结果都依赖上游当前数据；`news` 和搜索结果是位置引用，不保证跨时间稳定。
- 只调用读取工具，不调用写操作；未接入未提供 Schema 的 `get_sample` 或其他未文档化接口。
