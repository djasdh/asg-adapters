# TechSnif 适配器

适配器 ID：`techsnif-acb94e7e`。上游为 TechSnif MCP，Registry 元数据给出的远端地址是 `https://mcp.techsnif.com`，npm 包是 `@techsnif/mcp-server@4.0.0`。本适配器只通过网关的 `ctx.mcp.call` 只读调用上游，不把上游工具逐个暴露，只提供搜索和对象读取两类业务能力。

## 业务对象与地址

| 对象类型 | 业务含义 | 地址格式 | 示例 |
| --- | --- | --- | --- |
| `news` | 科技新闻故事簇 | `techsnif-acb94e7e@news=<id>` | `techsnif-acb94e7e@news=1` |
| `article` | 单篇报道或来源文章 | `techsnif-acb94e7e@article=<id>` | `techsnif-acb94e7e@article=1` |
| `trend` | 科技趋势 | `techsnif-acb94e7e@trend=<id>` | `techsnif-acb94e7e@trend=1` |
| `event` | 科技活动或事件 | `techsnif-acb94e7e@event=<id>` | `techsnif-acb94e7e@event=1` |

地址中的 `<id>` 支持 URL 编码，用于承载包含特殊字符的上游标识。已知 ref 时可直接调用 `resolve` 冷启动读取，不依赖先搜索或历史会话。对象内容原样放在返回值的 `data` 中；不预取关联报道，也不把列表中的其他条目塞进单对象响应。

## 业务能力

### 1. 搜索

入口：`engine`，搜索运行时 ID 为 `gateway.search:techsnif`，名称 `techsnif`。

业务输入：

- 必填查询词 `query`。
- 可选召回上限 `options.recallLimit`，内部限制在 1 到 50，默认 10。

业务输出：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每个结果是一条单行文本，`ref` 指向 `news` 对象。
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。

上游工具与转换：

- 搜索调用私有源 `techsnif_search_news`，对应上游工具 `search_news`。
- 参数为 `{ query, limit }`，其中 `limit` 来自 `recallLimit`。
- 从上游响应的 `results`、`items`、`news`、`stories`、`articles`、`clusters` 或 `data` 中提取数组；兼容 `structuredContent` 和文本 JSON。
- 只把带有可用 ID 的条目转换为候选，标题与摘要压缩为单行文本，ID 经过 URL 编码后拼成 `news=<id>` 引用，并按 `ref` 去重。

### 2. 对象读取

入口：`resolve(address, options, ctx)`。

业务输入：完整的对象地址，例如 `techsnif-acb94e7e@news=123`。

业务输出：`{ type, data }`，其中 `type` 为 `article`、`event`、`news` 或 `trend`，`data` 为上游返回的对象。对象读取失败时抛出带 `code` 的错误，可能包括 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 和 `OBJECT_UPSTREAM`。

上游工具与转换：

| 对象 | 私有源 | 上游工具 | 调用参数 |
| --- | --- | --- | --- |
| `news` | `techsnif_get_news` | `get_news` | `{ id }` |
| `article` | `techsnif_get_article` | `get_article` | `{ id }` |
| `event` | `techsnif_get_events` | `get_events` | `{ id }` |
| `trend` | `techsnif_get_trends` | `get_trends` | `{ id }` |

中间转换规则：

- 解析地址并解码 `<id>`；纯数字且长度不超过 15 位的 ID 转为数字，其余保持字符串。
- 读取结果优先使用 MCP 的 `structuredContent`，否则解析 `content[].text` 中的 JSON。
- 如果上游返回数组或 `{ news: [...] }`、`{ item: ... }`、`{ result: ... }`、`{ data: ... }` 包装，则按对象 ID 精确匹配目标，不取第一项；匹配不到时抛出 `OBJECT_NOT_FOUND`。
- 上游工具错误不会被当成对象数据返回。错误消息包含认证、未授权、401、403、API Key 或 Token 时映射为 `OBJECT_AUTH_REQUIRED`；包含未找到语义时映射为 `OBJECT_NOT_FOUND`。

事件和趋势使用集合型上游工具时，附加的 `id` 可能被上游忽略并被服务端 Schema 丢弃，此时由适配器在返回列表中精确筛选。

## 网关绑定

`gateway.yaml` 为每个原生工具分别绑定一个私有 MCP 源，全部标记为 `adapter_only: true`，并把源列入 `extensions.techsnif-acb94e7e.mcp_sources`。当前统一使用 Registry 中声明的 Streamable HTTP 远端 `https://mcp.techsnif.com`，超时 30 秒。五个源对应：搜索、新闻、文章、事件、趋势。

## 部署与凭据

- 将四个文件按包结构部署，清单入口指向 `index.mjs`。
- 网关需能访问 `https://mcp.techsnif.com`。
- 当前配置未添加任何认证头或环境变量，因为 Registry 元数据未声明远端需要鉴权。若实际部署要求凭据，只能通过网关环境变量和 `headers` 中的 `env:NAME` 占位配置，不要把凭据写入仓库或 README。
- 上游 npm 包也提供了 stdio 启动方式，但当前网关片段使用远端 HTTP，不需要安装 npm 包。若改用 stdio，应把对应源改为 `npx` 启动 `@techsnif/mcp-server@4.0.0`，并保持工具名与源映射一致。

## 未实测情况与部署前核对

本次没有联网调用上游，也没有实际凭据可用于实测。输入材料只包含 Registry 元数据、对象类型和远端地址，没有包含上游 `tools/list` 返回的完整工具 Schema。因此以下是部署前必须核对的项目：

1. 五个上游工具名是否确为 `search_news`、`get_news`、`get_article`、`get_events`、`get_trends`。
2. 搜索参数是否使用 `query` 与 `limit`。
3. 对象读取是否使用 `id` 参数，以及事件、趋势工具是否接受按 ID 读取或只返回集合。
4. 上游实际 ID 字段是否为 `id`、`slug` 或 UUID 等字段，以及示例 ID 是否真实存在。
5. 远端是否真的无需认证，以及是否存在速率限制或区域限制。

如果实际工具名或参数名不同，只需同步修改 `gateway.yaml` 中对应源的 `tool` 字段和 `index.mjs` 中相应调用参数，不需要改变对象地址或搜索结果的 `news` 引用格式。
