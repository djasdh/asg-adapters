# 播客 RSS 与 Apple iTunes 情报适配器

适配器 ID：`podcast-rss-apple-itunes-show-guest-968106cf`

本扩展只提供两项业务原子能力：一次搜索返回播客候选；通过播客 RSS/Atom Feed 地址读取一个播客对象。单集、嘉宾与节奏指标内嵌在播客对象的 `recent_episodes`、`recent_guests` 等字段中，不单独伪造单集地址。

## 业务输入

### 搜索

搜索运行时接收：

- `query`：必填，传递给上游 Apple iTunes Podcast Search 的搜索词。
- `options.recallLimit`：可选，候选数量上限，内部截断为 1–50，默认 15。

搜索仅返回带有可用 `feed_url` 的候选，因为只有这类候选能生成可冷启动读取的对象引用。没有 `feed_url` 的 iTunes 结果不会生成引用。

### 对象读取

对象类型为 `podcast`，地址格式：

```text
podcast-rss-apple-itunes-show-guest-968106cf@podcast=feed=<encodeURIComponent(feed URL)>
```

示例：

```text
podcast-rss-apple-itunes-show-guest-968106cf@podcast=feed=https%3A%2F%2Fapi.substack.com%2Ffeed%2Fpodcast%2F1084089.rss
```

`<encodeURIComponent(feed URL)>` 是完整 RSS 2.0 或 Atom Feed URL 经 `encodeURIComponent` 编码后的结果。读取只接受无内嵌用户名/密码的 `http` 或 `https` URL，不依赖先前的搜索会话或内部 ID。

## 业务输出

### 搜索输出

成功时返回单行候选引用数组，每个候选包含：

- `ref`：可直接交给对象读取的完整引用。
- `text`：单行候选摘要，包含节目标题、发布者、主要类型、集数与活跃分层（上游可用时）。

失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把工具错误包装成候选。

### 对象输出

`resolve` 成功时返回：

```js
{ type: "podcast", data: { /* 上游解析后的播客情报记录 */ } }
```

主要字段包括 `itunes_id`、`show_title`、`publisher_name`、`description`、`primary_genre`、`genres`、`language`、`explicit_rating`、`feed_url`、`feed_format`、`total_episodes`、更新节奏与活跃度指标、`topic_tags`、`recent_guests`、`recent_episodes`。其中 `recent_episodes` 是内嵌单集记录，包含标题、发布时间、时长、摘要、单集链接、主题标签与嘉宾提及。

该适配器不返回 `links`，也不预取其他对象。

## 上游工具与中间转换

所有上游访问仅通过 `ctx.mcp.call` 以只读方式完成，绑定以下两个原生工具：

| 业务能力 | 上游工具 | 必要转换 |
| --- | --- | --- |
| 搜索候选 | `search_podcasts_and_rss` | 将业务 `query` 映射为 `query`；将候选数映射为 `max_itunes_results`、`max_output_items`；固定 `max_feeds_to_fetch: 0`，避免搜索阶段抓取 RSS 详情；从 `podcasts[].feed_url` 生成对象引用并过滤无 Feed URL 的项。 |
| 读取播客对象 | `inspect_podcast_rss_feeds` | 解码 `feed=` 地址得到 Feed URL；以单个 `rss_urls` 调用，固定 `max_feeds_to_fetch: 1`、`max_output_items: 1`、`max_episodes_per_feed: 5`；按 Feed URL 协议设置 `allow_http_feeds`；要求上游恰好返回一个播客。 |

上游响应优先读取 `structuredContent`，否则解析第一个文本内容块中的 JSON。上游 `isError` 或鉴权类错误会抛出带 `code` 的错误：无效地址为 `OBJECT_INVALID_REF`，未解析到播客为 `OBJECT_NOT_FOUND`，鉴权失败为 `OBJECT_AUTH_REQUIRED`，其他上游失败为 `OBJECT_UPSTREAM_ERROR`。

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展包，由 ASG 网关加载。
2. 上游为 Apify 托管的 Streamable HTTP MCP 服务：`https://mcp.apify.com?actors=devpulse_labs/podcast-rss-intel-mcp`。
3. 上游要求 `Authorization` 请求头。部署环境需设置：

```text
APIFY_AUTHORIZATION=Bearer <APIFY_TOKEN>
```

其中 `<APIFY_TOKEN>` 为 Apify 账户的 API Token。`gateway.yaml` 只使用 `env:APIFY_AUTHORIZATION` 占位，不包含实际凭据。若网关仅向请求头注入纯 Token 值，应改为在网关支持的凭据配置中提供 `Bearer` 前缀，或相应调整请求头格式。
4. 上游为 Apify Actor，可能产生按事件计费（搜索、解析 Feed 等）的 Apify 平台费用；使用前需确认账户令牌与预算/配额。

## 未实测说明

- 本适配器依据提供的上游仓库节选与 `server.json` 编写；编写环境没有实际 Apify Token，未对真实远端 MCP 完成联调。
- 工具名 `search_podcasts_and_rss`、`inspect_podcast_rss_feeds` 及响应结构来自上游 `src/mcp_server.py`、`src/models.py` 和 README。Apify 托管网关是否原样透出这两个工具名、是否附加包装字段，需要在部署时用真实令牌检查一次；若托管端工具名不同，应只调整 `gateway.yaml` 中对应 `tool`。
- 示例 Feed URL 来自上游 README 中的公开样例，未在编写环境验证其当前可访问性及最新解析结果。
- 搜索阶段固定 `max_feeds_to_fetch: 0`，因此搜索结果中的更新节奏、单集与嘉宾字段通常尚未经过 RSS 解析；完整信息需再读取对应 `podcast` 对象。
