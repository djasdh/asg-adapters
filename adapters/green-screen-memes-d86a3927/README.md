# Green Screen Memes 适配器（green-screen-memes-d86a3927）

## 定位

本适配器通过只读 MCP 调用访问 Green Screen Memes，对外提供业务对象和搜索候选，不把上游工具逐个暴露为能力。

- `meme`：一条可定位的绿幕表情包片段。
- `trending`：热门片段的集合页，集合项为 `meme` 引用记录。
- `tags`：库内常用标签词表，供调用方自行构造检索词。
- `usage`：当前凭据的套餐、调用量和视频下载余额。
- `search` 引擎：按查询返回 `meme` 候选引用。

不会自动选择第一条候选，也不会预取关联对象。筛选、排序、组合和导出由调用方完成。

## 对象地址与示例

地址前缀为 `green-screen-memes-d86a3927@`，网关按 `@` 分发后传给 `resolve` 的地址部分如下：

| 地址 | 类型 | 示例 |
|---|---|---|
| `meme=<id>` | `meme` | `green-screen-memes-d86a3927@meme=Shocked%20cat%20with%20big%20eyes%20` |
| `trending` | `collection` | `green-screen-memes-d86a3927@trending` |
| `tags` | `tags` | `green-screen-memes-d86a3927@tags` |
| `usage` | `usage` | `green-screen-memes-d86a3927@usage` |

`meme` 示例中的片段 ID 来自上游文档示例 `Shocked cat with big eyes `，末尾空格必须保留，因此在引用中编码为 `%20`。标签、趋势和用量为固定入口地址。所有实际数据读取都需要有效凭据；上游没有无需凭据即可读取业务数据的工具示例，本适配器也没有伪造匿名可读示例。

## 能力明细

### 1. 搜索候选（search 引擎）

- 业务输入：`query`（必填字符串），可选 `recallLimit`（正数时转换为整数，默认 8）。
- 上游工具：`search_green_screens`，参数为 `{ query, limit }`。
- 中间转换：
  - 去掉 `query` 首尾空白并压缩换行，空查询直接返回失败。
  - 将 `options.recallLimit` 转为正整数，非法值使用默认值 8。
  - 从 MCP 响应中读取 `structuredContent`，否则解析首个文本内容块中的 JSON。
  - 兼容上游列表为顶层数组、`data` 数组、`items` 数组或 `data.items` 数组的包装形式。
  - 仅保留带字符串 `id` 的片段，生成 `meme` 引用；摘要合并名称、描述、标签、键色和时长，并压成单行。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`；失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 说明：不返回 cursor 翻页；搜索结果只是候选，后续通过每个候选的 `meme` 引用单独读取。

### 2. `meme` 片段对象

- 业务输入：`meme=<id>` 中的 percent-encoded 片段 ID。
- 上游工具：`get_green_screen`，参数为 `{ id }`。
- 中间转换：对地址中的 ID 做 `decodeURIComponent`；空值或非法编码抛出 `OBJECT_INVALID_REF`。响应若为 `{ data: {...} }` 则解包 `data`，否则保留对象本体。
- 业务输出：`{ type: 'meme', data }`。`data` 保留上游片段字段，包括 `id`、`name`、`description`、`tags`、`chromaKeyColor`、`durationSeconds`、`thumbnailUrl`、`videoUrl`，以及上游附带的 ffmpeg 合成配方字段；配方字段名以上游实际响应为准，不做改名。
- 说明：视频链接为按 key 签名、约 6 小时有效的临时链接；适配器不下载、不缓存、不持久化。

### 3. `trending` 热门集合

- 业务输入：固定地址 `trending`，无额外业务参数。
- 上游工具：`get_trending`，以空参数 `{}` 调用。
- 中间转换：
  - 按与搜索相同的列表规则提取片段数组。
  - 每条记录转换为 `{ ref, text }`，其中 `ref` 指向对应 `meme`；不符合对象形状或缺少 `id` 的条目跳过，避免生成不可解析引用。
  - 上游若提供 `total`，原样转成数字放入 `data.total`。
- 业务输出：`{ type: 'trending', data: { items, total? } }`。
- 说明：上游 `get_trending` 文档未提供 cursor 参数，因此不生成 `links.next` 或 `links.prev`，也不猜测翻页参数。

### 4. `tags` 标签词表

- 业务输入：固定地址 `tags`。
- 上游工具：`list_tags`，以空参数 `{}` 调用。
- 中间转换：提取上游列表数组，原样放入 `data.tags`；条目的具体形状不被改写。
- 业务输出：`{ type: 'tags', data: { tags: [...] } }`。

### 5. `usage` 用量对象

- 业务输入：固定地址 `usage`。
- 上游工具：`get_usage`，以空参数 `{}` 调用。
- 中间转换：若响应为 `{ data: {...} }` 则解包，否则保留对象本体。
- 业务输出：`{ type: 'usage', data }`，通常包含套餐名称、`videos` 下载额度、`calls` 调用额度和 `upgrade` 信息。
- 说明：此对象必须使用有效凭据；凭据无效时返回鉴权类错误。

## 错误与解析规则

- MCP 返回 `isError` 或调用抛错时，适配器不把错误文本当作对象数据。
- 错误消息匹配 401、unauthorized、API key、Bearer 等时使用 `OBJECT_AUTH_REQUIRED`；匹配 403、forbidden 时也使用 `OBJECT_AUTH_REQUIRED`。
- 匹配 404、not found、no such 时使用 `OBJECT_NOT_FOUND`。
- 匹配 429、rate limit、quota 时使用 `UPSTREAM_RATE_LIMITED`。
- 其他上游失败使用 `UPSTREAM_ERROR`；响应结构不符合预期使用 `UPSTREAM_INVALID_RESPONSE`；未知地址或非法 ID 使用 `OBJECT_INVALID_REF`。
- MCP 响应优先读取 `structuredContent`；否则解析 `content` 中首个文本块的 JSON。非 JSON 文本不会冒充业务对象。

## 部署与凭据

1. 部署 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 README。
2. 在网关进程环境中设置 `GSM_API_KEY`。由于 `gateway.yaml` 中只写 `Authorization: "env:GSM_API_KEY"`，该变量的值必须是完整的请求头值，即 `Bearer <API_KEY>`，包含 `Bearer ` 前缀，不要写成文件或提交到仓库。
3. 上游端点为 Streamable HTTP：`https://api.greenscreenmemes.app/mcp`。
4. API key 可在 `https://api.greenscreenmemes.app/dashboard` 获取。文档说明免费 Sandbox key 包含一次性 50 次视频下载和每月 30,000 次调用额度，仅用于构建和测试；发布用途需要付费套餐。
5. 每个上游 MCP 工具调用都计一次调用；搜索和缩略图不消耗视频下载次数，下载片段才消耗。
6. `gateway.yaml` 只绑定本适配器实际使用的五个只读工具：`search_green_screens`、`get_green_screen`、`get_trending`、`list_tags`、`get_usage`，并全部标记为 `adapter_only: true`。

## 未实测与范围边界

- 未在真实网关上实测：没有可用凭据，也没有实际调用上游 MCP 端点。对象字段和列表包装按仓库文档与 MCP 常见响应格式实现，并通过 `structuredContent` / JSON 文本双路径解析。
- `get_green_screen` 的 ffmpeg 配方字段名未在证据中给出，因此代码原样保留上游对象，不臆造字段名。
- `trending` 只返回 `get_trending` 的单次结果，不实现未经文档确认的游标翻页。
- 上游存在 `list_collections` 和 `get_collection`，但证据中没有可用于 `collection` 对象的真实集合 ID 示例，且集合响应结构未给出，因此没有声明独立 `collection` 对象，也没有生成不可解析的集合引用。`make_meme` 不在证据列出的只读工具中，且可能产生编辑链接或写入行为，因此未实现。
- `get_trending`、`list_tags`、`get_usage` 以空参数调用；若上游未来要求必填参数，适配器会明确报上游错误，不会伪造参数或静默降级。
- 签名媒体链接约 6 小时后失效；需要再次读取 `meme` 获取新链接。
