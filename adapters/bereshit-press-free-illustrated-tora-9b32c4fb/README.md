# Bereshit Press 免费插图妥拉图书馆适配器

适配器 ID：`bereshit-press-free-illustrated-tora-9b32c4fb`

上游为 Bereshit Press 的远端 MCP 服务 `https://mcp.bereshitpress.com/mcp`，采用 MCP Streamable HTTP（JSON-RPC 2.0 over POST），无需登录。上游只开放免费书库，并随书返回规范链接与署名/许可信息。

本适配器只提供两类业务对象：`book`（书籍元数据）与 `illustration`（单张教学插图）；同时提供一个书籍搜索入口。不把上游的正文、释义、每周妥拉段落、章节计数等工具逐个照搬为业务能力。

## 业务能力

### 1. 搜索书籍

- 业务输入：`query`（非空字符串，匹配英文/希伯来文书名、作者、分类）；可选召回数量由搜索运行时的 `options.recallLimit` 传入，默认 10，范围 1–50。
- 业务输出：`{ok, latencyMs, results}`。成功时 `results` 为候选数组，每项是 `{ref, text}`：
  - `ref`：`bereshit-press-free-illustrated-tora-9b32c4fb@book=<book_id>`，可直接用于冷启动读取。
  - `text`：单行文本，包含英文名、希伯来文名、作者、分类与规范链接，内部换行已折叠。
- 失败时返回 `{ok:false, latencyMs, error:{kind:"api", message:"失败原因"}}`。

### 2. 读取书籍对象 `book`

- 业务输入：地址 `bereshit-press-free-illustrated-tora-9b32c4fb@book=<book_id>`，例如 `...@book=mishnah-berakhot`、`...@book=genesis`。不需要先搜索或获取任何内部 ID，`book_id` 即业务地址的一部分。
- 业务输出：`{type:"book", data}`，`data` 字段为：
  - `id`、`en`、`he`、`author`、`category`、`cats`、`era`、`url`
  - `availability`：`{text, elucidation, illustrations}` 三个布尔值，表示上游是否探测到对应内容文件
  - `attribution`：上游返回的署名、来源、许可与权利说明字符串数组
- 错误：格式无效为 `OBJECT_INVALID_REF`；上游明确表示不在开放书库，或返回的 `id` 与请求不一致时为 `OBJECT_NOT_FOUND`；其他上游/解析错误直接抛出普通错误。
- 不返回书籍正文或释义，也不预取插图。

### 3. 读取插图对象 `illustration`

- 业务输入：地址 `bereshit-press-free-illustrated-tora-9b32c4fb@illustration=<book_id>/<chapter>:<unit>/<ordinal>`。
  - `<chapter>:<unit>` 是上游插图索引键，文档示例为 `1:1`。
  - `<ordinal>` 是同一键下插图数组的 1 起始序号，用于从上游同键返回的多张图中指定一张。
  - 示例：`bereshit-press-free-illustrated-tora-9b32c4fb@illustration=genesis/1:1/1`。
- 业务输出：`{type:"illustration", data, links}`，`data` 字段为：
  - `book_id`、`key`、`ordinal`
  - `case`（字符串或 `null`）、`cases`（字符串数组）
  - `img`、`thumb`（上游已转为绝对地址的图片/缩略图 URL）
  - `cap_en`、`cap_he`（英文与希伯来文说明）
  - `links.book` 指向该插图所属的书籍对象，可继续读取书籍元数据；不预取书籍。
- 错误：格式无效为 `OBJECT_INVALID_REF`；书籍不在开放书库、该键没有插图或序号越界为 `OBJECT_NOT_FOUND`；其他上游/解析错误直接抛出普通错误。

## 上游工具与中间转换

| 网关源键 | 上游原生工具 | 业务用途 | 适配器内部转换 |
|---|---|---|---|
| `bereshit_search_library` | `search_library` | 书籍搜索 | 传 `{query, limit}`，`limit` 取 `recallLimit` 并限制在 1–50；解析上游返回的 JSON 文本；只保留 `id` 可安全写入地址的记录；将结果映射为 `adapterId@book=<id>` 与单行展示文本。上游提示被保留的错误通过 `ok:false` 返回。 |
| `bereshit_lookup_book` | `lookup_book` | 精确读取指定 `book_id` 的元数据 | 传 `{book_id}`；上游对未知 ID 可能退化为模糊标题匹配，因此适配器强制校验返回的 `meta.id` 必须等于请求的 `book_id`，否则返回 `OBJECT_NOT_FOUND`；随后把字段规范化为稳定的 `book` 数据。上游“该书不在开放书库”的错误映射为 `OBJECT_NOT_FOUND`。 |
| `bereshit_get_illustrations` | `get_illustrations` | 读取指定键下的单张插图 | 解析地址得到 `book_id` 与 `chapter:unit` 键，调用时传 `{book_id, unit:"<chapter>:<unit>"}`；解析返回 JSON 的 `illustrations` 数组，筛选 `item.key === 键` 的项，再按 1 起始序号取单项；无插图文本响应或数组不足时返回 `OBJECT_NOT_FOUND`；附加指向所属书籍的 `links.book`。 |

未使用的上游工具：`get_text`、`get_elucidation`、`get_this_week`。当前任务只要求 `book` 与 `illustration`，这些内容不伪装成已声明的对象，也不改变上游的署名与许可。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一扩展包目录。
2. 将 `gateway.yaml` 片段合并到网关配置，确保三个 `mcp_sources` 源键实际存在且为 `adapter_only: true`，并让扩展键严格使用适配器 ID。
3. 由网关加载 `index.mjs`。本扩展无 npm 依赖、无构建步骤，使用 Node.js ESM 运行。
4. 启动后搜索入口的 `engine.id` 为 `gateway.search:bereshit-press-free-illustrated-tora-9b32c4fb`，`engine.name` 与 manifest 的适配器 ID 一致。

## 凭据要求

当前上游公开端点不需要任何凭据、Cookie 或 API Key，因此 `gateway.yaml` 未配置认证头，也没有任何实际密钥。若未来上游改为需要认证，只能在网关配置中用 `env:变量名` 引用密钥，不应把实际值写入扩展包。

## 未实测与限制

- 本包未对真实远端端点执行过在线调用；字段、工具名与参数均依据所给上游源码与文档实现。
- 书籍示例 `mishnah-berakhot`、`genesis` 来自上游工具说明中的开放书库示例，但当前是否仍全部开放、以及元数据具体内容，需要在部署后实测。
- 插图示例地址采用文档给出的 `<chapter>:<unit>` 键格式（`1:1`）并指定第 1 项；上游并未提供插图搜索工具，无法预先确认 `genesis/1:1/1` 当前一定有数据。若该键无插图，读取会如实返回 `OBJECT_NOT_FOUND`，不会猜取其他插图或擅自返回第一项。
- 上游 `get_illustrations` 的单项/章节响应有约 24000 字符截断逻辑；同一键下插图极多时，返回文本可能被截断，适配器会因 JSON 无法解析而报错，不会伪造数据。
- 上游部分文本可能采用 CC-BY-NC 等许可；使用方必须保留返回的 `url`、`attribution` 及许可说明，不得把许可文本表述为 Bereshit Press 原创。
- 上游书库成员、插图与探测可用性会动态变化，适配器仅按请求读取当时结果，不缓存也不预取。
