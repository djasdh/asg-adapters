# Nexus AI News 适配器

## 身份与范围

- 平台：Nexus AI News（上游 MCP：`https://nexus.carapace.bot/mcp`）
- adapterId：`nexus-ai-news-0f3e8083`
- 领域：`news`
- 对外对象：`news`（新闻页及可定位的新闻条目）、`event`（事件类型汇总）
- 对外搜索：`gateway.search:nexus-ai-news-0f3e8083`

本适配器只读访问上游公开 MCP。事件类型取值来自上游文档：`launch`、`funding`、`release`、`acquisition`、`paper`、`update`、`shutdown`、`other`。

## 业务能力

### 搜索

输入：

- `query`：必填，1–200 字符。
- `options.recallLimit`：可选，映射为上游 `search_news` 的 `limit`，限制在 1–50，未给出时使用 20。
- `options.signal`：取消信号，透传给上游调用。

处理：调用上游 `search_news`，将返回条目逐条转换为可冷启动读取的 `news` 引用，并生成单行文本。

输出：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
- 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- `text` 为单行，包含标题、来源、发布时间、分类、事件类型、显著性、URL 与摘要；换行会被折叠，避免拆成多个候选。

### `news` 对象

引用模式：

- `nexus-ai-news-0f3e8083@news=latest&limit=5&vertical=...&event_type=...&source=...&since=...&cursor=...`
  通过上游 `get_latest_news` 读取一页新闻。`limit` 为 1–50，默认 20。上游返回 `next_cursor` 时，顶层 `links.next` 提供下一页引用；不预取下一页。
- `nexus-ai-news-0f3e8083@news=search&q=agents&limit=5&vertical=...&event_type=...&source=...&since=...`
  通过上游 `search_news` 按关键词读取相关新闻，不支持游标分页。
- `nexus-ai-news-0f3e8083@news=item&k=<base64url>`
  读取单个新闻条目。该引用由搜索候选或列表行自动生成，不要求调用者自行构造。

输出：

- `data.items`：内嵌的新闻行数组。因为上游不返回独立新闻 ID，行内嵌在对象数据中；每行同时带有 `ref`，可继续读取该条新闻。
- 每行保留上游字段：`title`、`url`、`source`、`published_at`、`excerpt`、`vertical`、`event_type`、`significance`，并附加 `ref`。
- 顶层的 `links.next`（仅 `latest` 有下一页时）与 `links.event`（单条读取且 `event_type` 可识别时）是引用，均不预取。

`news=item` 的中间转换：

1. 列表或搜索条目生成引用时，把上游返回的 `url` 与 `title` 编码为 base64url 的 `{"u": url, "t": title}`。
2. 读取该引用时，先取出标题并清理为检索词，调用 `search_news`（最多 50 条）。
3. 将结果 URL 规范化后与目标 URL 做精确匹配，必须唯一命中。
4. 未命中或多条命中都抛出 `OBJECT_NOT_FOUND`，不会把第一条近似结果当成目标。

### `event` 对象

引用：`nexus-ai-news-0f3e8083@event=<event_type>`，例如 `@event=funding`。

输入：标准事件类型字符串；未知类型抛出 `OBJECT_NOT_FOUND`。

处理：调用上游 `get_feed_stats`，读取 `event_types` 映射中的计数。合法事件类型若未出现在映射中，计数为 0。

输出：

- `data`：`{ event_type, count, total }`。`count` 是该事件类型的条目数，`total` 是上游统计的总条目数。
- `links.news`：指向按该事件类型筛选的最新新闻页，不预取。

说明：上游没有独立的“事件”实体，只有新闻上的 `event_type` 分类维度与统计数据；因此 `event` 对象表示该分类维度的真实汇总，不伪造单条事件记录。

## 上游工具与转换

| 上游工具 | 用途 | 适配器中的位置 | 转换 |
|---|---|---|---|
| `search_news` | 关键词搜索、单条新闻冷启动定位 | 搜索运行时、`news=search`、`news=item` | `query`/`limit`/筛选参数透传；返回条目转为内嵌行与 `news` 引用；`isError` 转为 `UPSTREAM_ERROR` |
| `get_latest_news` | 按时间浏览新闻并翻页 | `news=latest` | 筛选与 `limit` 透传；`next_cursor` 转为 `data.next_cursor` 和 `links.next` |
| `get_feed_stats` | 事件类型覆盖统计 | `event` 对象 | 读取 `event_types[event_type]` 和 `total`，生成事件汇总对象及 `links.news` |

通用转换：

- 上游 MCP 返回优先读取 `structuredContent`，否则解析 `content` 中的文本 JSON。
- 上游工具返回 `isError` 或响应无法解析时抛出错误，不把错误响应当作业务对象。
- `event_type` 在读取前按文档允许值校验；`limit`、`cursor`、`since`、`source` 等在调用前做基础形状校验。
- 不使用上游工具名充当业务对象名；不预取 `links.next` 或 `links.event` 指向的数据。

## 部署

- `asg-extension.json`：V2 manifest，包含 `provides: ["search"]`、搜索运行时声明以及 `news`、`event` 两个对象。
- `index.mjs`：单文件 ESM，无第三方依赖，需要 Node.js 22 或支持 `Buffer.toString("base64url")` 的 Node 运行时。
- `gateway.yaml`：三个私有 `adapter_only` MCP 源，均绑定到同一个上游 Streamable HTTP 地址；`extensions` 键严格使用 adapterId `nexus-ai-news-0f3e8083`，`mcp_sources` 指向这三个源。

## 凭据要求

上游 MCP 为公开只读服务，当前不需要任何凭据，因此 `gateway.yaml` 未配置 `headers`，也无需为适配器设置密钥环境变量。若未来上游要求认证，应在网关的 HTTP transport 上使用 `env:NAME` 形式注入请求头，不要把密钥写入 manifest、源码或 README。

上游仅提供公开 `/mcp`；仓库中管理接口所需的 `API_KEY` 等配置与本适配器无关。

## 未实测与已知边界

- 本文档依据给定仓库说明、MCP 工具描述及输入 Schema 编写，未在真实上游执行在线调用，因此未实测示例响应的具体条目数、统计数值或游标值。
- 示例 `news=latest&limit=5`、`news=search&q=agents&limit=5`、`event=funding` 均按上游公开 Schema 构造；实际是否返回非空新闻取决于上游索引状态，`event=funding` 即使当前计数为 0 也会返回合法汇总对象。
- 上游不提供按 URL 或 ID 直接读取新闻的接口；单条 `news=item` 依赖标题检索后在最多 50 条结果中按 URL 精确匹配。若目标不在结果集内，会明确返回 `OBJECT_NOT_FOUND`，不做近似替换。
- 上游公开 MCP 存在速率限制和可能的禁用策略；超限或鉴权变化会以错误返回，不会伪装成新闻或事件对象。
