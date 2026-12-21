# Lion Reader 单源适配器（lion-reader-10a9cac3）

## 1. 上游与凭据要求

- 上游 MCP 地址：`https://lionreader.com/api/mcp`，Streamable HTTP。
- 上游要求 `Authorization: Bearer ...`。依据上游代码，MCP 端点接受带 `mcp` scope 的 OAuth token 或带 `mcp` scope 的 API token；未登录、缺少 Authorization、token 失效或无权限时返回 401/403，并在响应中给出 OAuth 资源元数据。
- 本适配器不内置任何凭据。部署时设置环境变量 `LION_READER_AUTHORIZATION`，其值必须是完整请求头值，例如 `Bearer <token>`。`gateway.yaml` 中只使用 `env:LION_READER_AUTHORIZATION` 占位。
- Lion Reader 的文章、订阅和集合均属于登录账户，材料中没有无需登录即可读取的公开 MCP 数据。因此所有对象和搜索能力都需要有效凭据。
- 网关必须能访问 `https://lionreader.com/api/mcp`，并允许该远端 HTTP 传输。

## 2. 业务输入与输出

### article

- 输入地址：`lion-reader-10a9cac3@article=<id>`，`<id>` 是 Lion Reader 条目 ID。
- 输出：`{ type: "article", data: <上游条目>, links?: { feed: { ref, text } } }`。
- 条目字段以真实上游返回为准，通常包含 `id`、`title`、`url`、`content`、`summary`、`author`、`publishedAt`、`read`、`starred`、`subscriptionId`、`subscriptionIds` 等。
- 若条目存在 `subscriptionId`，只生成指向 `feed=<subscriptionId>` 的关联引用，不预取订阅对象。
- 找不到条目时抛出 `OBJECT_NOT_FOUND`；上游鉴权失败时抛出 `OBJECT_AUTH_REQUIRED`。

### feed

- 输入地址：`lion-reader-10a9cac3@feed=<id>`，`<id>` 是订阅 ID。
- 输出：`{ type: "feed", data: <上游订阅对象> }`。
- 返回任意类型的订阅，包括 RSS/Atom 订阅、邮件通讯、合集和已保存条目源；不额外改写上游字段。

### newsletter

- 输入地址：`lion-reader-10a9cac3@newsletter=<id>`。
- 输出：`{ type: "newsletter", data: <上游订阅对象> }`。
- 读取到订阅后校验其 `type` 为 `email` 或 `newsletter`；不匹配时抛出 `OBJECT_NOT_FOUND`，避免把普通 RSS 订阅误当邮件通讯。

### rss-feed

- 输入地址：`lion-reader-10a9cac3@rss-feed=<id>`。
- 输出：`{ type: "rss-feed", data: <上游订阅对象> }`。
- 读取到订阅后校验其 `type` 为 `web`、`rss`、`rss-feed`、`feed` 或 `atom`；不匹配时抛出 `OBJECT_NOT_FOUND`。

### collection

- 输入地址：`lion-reader-10a9cac3@collection=<view>[:<cursor>]`。
- 可用视图：`articles`、`subscriptions`、`newsletters`、`rss-feeds`。
- 输出：`{ type: "collection", data: { view, items: [{ ref, text }] }, links?: { next: { ref } } }`。
- `articles` 视图返回文章引用；`subscriptions` 返回通用订阅引用；`newsletters` 和 `rss-feeds` 在当页订阅中按类型过滤后返回对应引用。
- 翻页只通过 `links.next` 提供，不预取后续页。

### 搜索

- 引擎 ID：`gateway.search:lion-reader-10a9cac3`，引擎名：`lion-reader-10a9cac3`。
- 输入：查询字符串和 `options.recallLimit`（适配器限制在 1 到 50 之间）。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每条结果指向一个 `article=<id>` 引用；失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 搜索文本会合并标题、订阅/站点名、摘要或作者，并把换行压成单行，避免结果被拆成多个候选。

## 3. 上游工具与中间转换

| 网关私有源 | 上游工具 | 调用参数 | 用途与转换 |
| --- | --- | --- | --- |
| `lion_reader_get_entries` | `get_entries` | `{ ids: [id] }` | 按已知文章 ID 冷启动读取文章；从返回数组中按 `id` 精确匹配，匹配不到即 `OBJECT_NOT_FOUND`。 |
| `lion_reader_list_entries` | `list_entries` | `{ limit, cursor? }` | 读取 `collection=articles` 的一页文章，转换为 `article=<id>` 引用记录。 |
| `lion_reader_list_subscriptions` | `list_subscriptions` | `{ limit: 100, cursor? }` 或 `{ limit: 50, cursor? }` | 读取订阅集合；也用于按 ID 定位 `feed`、`newsletter`、`rss-feed`。按 `nextCursor` 最多扫描 50 页，找到精确 ID 才返回。 |
| `lion_reader_search_entries` | `search_entries` | `{ query, limit }` | 执行搜索并把条目列表转换为文章候选引用。 |

公共转换规则：

1. 地址解析：`resolve` 收到的地址已去掉 `adapter@` 前缀，形如 `article=<id>`、`feed=<id>`、`collection=articles`。ID 和游标使用 URL 编码；解码失败或前缀未知时抛出 `OBJECT_INVALID_REF`。
2. MCP 结果解析：优先读取 `result.structuredContent`；没有时从 `content` 中查找文本项并 `JSON.parse`。`result.isError` 为真时按错误文本映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM`。
3. 列表字段兼容：条目列表依次尝试 `entries`、`items`、`results`、`articles`；订阅列表依次尝试 `subscriptions`、`items`、`feeds`；游标依次尝试 `nextCursor`、`next_cursor`、`cursor`。
4. 关联对象：文章只生成 `links.feed`；集合只生成 `links.next`；不预取关联对象或后续页。
5. 所有写操作、已读/星标修改、保存文章、订阅管理和全文抓取都不在适配器能力范围内，只通过 `ctx.mcp.call` 调用只读工具。

## 4. 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展包目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置；扩展键必须保持为 `lion-reader-10a9cac3`。
3. 在网关运行环境中设置 `LION_READER_AUTHORIZATION`，值为完整的 `Bearer <token>` 请求头内容。不要写入仓库或明文配置文件。
4. 重启或重载网关后，使用 `collection=articles`、`collection=subscriptions` 等无需预先知道 ID 的地址验证凭据和连通性。
5. 取得真实文章/订阅 ID 后，再使用 `article=<id>`、`feed=<id>`、`newsletter=<id>`、`rss-feed=<id>` 读取具体对象。

## 5. 未实测与限制说明

- 本次交付未连接真实 Lion Reader 账户，未执行在线 MCP 调用；以下内容来自材料中的上游接口、模型和认证实现，但工具清单与参数 Schema 未在材料中完整展开。
- 上游工具名 `get_entries`、`list_entries`、`list_subscriptions`、`search_entries`，以及参数 `ids`、`query`、`limit`、`cursor` 与返回字段名，是按上游 REST/模型命名和 MCP 描述推断并做了兼容解析；实际部署前应以真实 `tools/list` 结果核对，若名称或参数不同，只需同步修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 中对应调用参数。
- `newsletter` 的 `email`/`newsletter` 类型值和 `rss-feed` 的 `web`/`rss` 等类型值来自上游条目/订阅类型证据的合理映射；若账户返回其他类型字符串，需要按真实值调整。
- `manifest` 中 `article`、`feed`、`newsletter`、`rss-feed` 的 ID 示例是 UUID 格式占位符，不是可保证读取的真实账户 ID；`collection` 的四个示例不依赖具体 ID，登录后可直接读取。部署后应通过集合或搜索取得真实 ID 再替换示例。
- 订阅按 ID 定位采用分页扫描，最多 50 页；订阅数量超过扫描上限时可能返回 `OBJECT_NOT_FOUND`，此时可改用集合视图继续翻页定位。
- `collection=newsletters` 和 `collection=rss-feeds` 只在当页结果中过滤，不跨页补足数量；需要完整结果时由 Agent 根据 `links.next` 翻页并在 Python 中筛选。
- 没有公开匿名数据，因此未提供无需凭据的成功读取示例；未验证真实环境中的 401/403 文案是否总能被错误分类逻辑识别。
