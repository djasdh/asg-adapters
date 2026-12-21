# gate-news-4d994295

Gate News MCP 的 ASG 单源适配器。仅通过 `ctx.mcp.call` 只读访问上游 `https://api.gatemcp.ai/mcp/news`，对外提供新闻搜索、资讯读取和事件读取能力。

## 业务输入

### 搜索

- 输入：`query`，必填，非空字符串，最长 500 字符。
- 召回数量：`options.recallLimit`，默认 10，限制为 1 到 50。
- 行为：调用 Gate News 的 `news_feed_search_news`。
- 输出：`{ ok, latencyMs, results }`。
  - 成功时每个候选为 `{ ref, text }`。
  - 候选引用格式：`gate-news-4d994295@news=<base64url(query)>.<8位小写十六进制哈希>`。
  - 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

### 对象读取

#### `news`

- 结果页引用：`gate-news-4d994295@news=<base64url(query)>`
  - 读取该关键词的新闻检索结果页。
  - 返回 `type: "news"`，`data` 包含 `query` 与 `items`。
- 单条资讯引用：`gate-news-4d994295@news=<base64url(query)>.<8位哈希>`
  - 重新执行同一关键词检索，并按稳定标识匹配对应资讯。
  - 返回 `type: "news"`，`data` 为匹配到的资讯记录。
  - 找不到时抛出 `OBJECT_NOT_FOUND`。

示例地址：`gate-news-4d994295@news=Qml0Y29pbg`，其中 `Qml0Y29pbg` 是 `Bitcoin` 的 base64url 编码。

#### `event`

- 最新事件列表：`gate-news-4d994295@event=latest`
  - 调用 `news_events_get_latest_events`。
  - 返回 `type: "event"`，`data.items` 为事件记录；能识别到事件 ID 时，记录中会附带可直接读取的 `ref`。
- 事件详情：`gate-news-4d994295@event=<base64url(event_id)>`
  - 解码后调用 `news_events_get_event_detail`。
  - 返回 `type: "event"`，`data` 为上游事件详情。
  - 找不到时抛出 `OBJECT_NOT_FOUND`。

示例地址：`gate-news-4d994295@event=latest`。

## 上游工具与中间转换

| 能力 | 上游工具 | 中间转换 |
|---|---|---|
| 新闻搜索 | `news_feed_search_news` | 传递 `query`；从多种常见列表字段中提取记录；生成可冷启动读取的引用；文本压缩为单行 |
| 资讯读取 | `news_feed_search_news` | 解码查询参数；结果页直接返回，单条资讯通过查询重放与哈希匹配，不依赖之前的搜索会话 |
| 最新事件 | `news_events_get_latest_events` | 不传参数；提取事件列表；提取事件 ID 后附带 `ref` |
| 事件详情 | `news_events_get_event_detail` | 解码事件 ID；以 `event_id` 调用；兼容顶层包装字段与 `event` 字段 |

说明：

- 引用中的查询使用 base64url 编码，避免关键词中的特殊字符破坏地址格式。
- 单条资讯哈希使用资讯的 ID、链接、标题、摘要等稳定字段计算 FNV-1a 32 位摘要，仅用于同一查询结果内的再次定位。
- 上游响应优先读取 `structuredContent`，否则解析 `content[].text` 中的 JSON；常见 `{ code, msg, data }` 包装会剥离。
- 列表字段按 `items`、`list`、`results`、`records`、`news`、`events` 等常见名称提取。
- 适配器不会预先读取关联对象，也不会把不同资讯或事件组合、筛选后再返回。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入同一扩展目录。
2. 由 ASG 网关加载 `asg-extension.json`，并使用 `index.mjs` 作为入口。
3. `gateway.yaml` 已为三个上游工具分别绑定私有 `adapter_only` MCP 来源，统一连接到 `https://api.gatemcp.ai/mcp/news`。
4. 运行时需要 Node.js 18 或更高版本；实现只使用 Node 内置能力，不需要安装额外 npm 依赖。
5. 搜索能力标识为 `gateway.search:gate-news`，与 manifest 中的 `search_engines` 一致。

## 凭据要求

- 上游 `/mcp/news` 为公开端点，不需要 Gate 账号、OAuth2、API Key 或其他凭据。
- 本适配器不需要配置环境变量或密钥文件。
- 若部署环境有代理、防火墙或网络出口限制，由网关运行环境负责放行对 `https://api.gatemcp.ai/mcp/news` 的 HTTPS 访问。

## 未实测说明

- 当前交付未在真实网关中连接上游执行端到端调用，也未验证实时返回数据。
- 现有上游材料只列出了工具名称与用途，未提供完整参数 Schema。实现按工具名称使用最小参数：搜索传 `query`，最新事件不传参数，事件详情传 `event_id`。
- 响应解析采用兼容性提取，未针对真实响应字段逐一实测。部署前应通过上游 `tools/list` 核对工具参数，并用真实响应验证列表字段、事件 ID 字段以及事件详情包装结构。
- 示例地址用于说明地址格式；其中 `event=latest` 使用无参数入口，`news=Qml0Y29pbg` 等价于查询 `Bitcoin`，不表示已验证某条实时资讯或事件记录。
