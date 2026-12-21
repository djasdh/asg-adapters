# ScrapeMapsAPI 适配器（scrapemapsapi-ef4c1408）

本适配器只读接入 ScrapeMapsAPI MCP，提供 Google Maps 地点搜索、地点详情、评论分页与单条评论定位。上游工具返回的是面向模型排版的紧凑文本，而不是 JSON；适配器在 `index.mjs` 中解析这些文本并整理为对象或集合，不把上游四个工具逐个暴露为业务能力。

## 业务输入与输出

### 搜索能力

- 搜索入口：`engine.id = gateway.search:scrapemapsapi-ef4c1408`，`engine.name = scrapemapsapi-ef4c1408`，与 manifest 的 `search_engines` 一致。
- 输入：文本查询 `query`，如 `pizzeria in Naples`、`coffee near 45.4642, 9.19`；可选 `recallLimit` 用于控制召回数量，范围 1–20，默认 10。
- 输出：`{ok: true, latencyMs, results: [{ref, text}]}`，每个 `ref` 都是可直接冷启动读取的 `scrapemapsapi-ef4c1408@place=...`；`text` 是单行地点摘要。失败返回 `{ok: false, latencyMs, error: {kind: 'api', message}}`。
- 上游工具：`search_places`。中间转换：解析 `N places for "..."`、编号地点块、`ref:` 行与 `More results: ... cursor="..."`，将上游返回的 `ref`（Place ID/CID/feature ID 的统一标识）URL 编码后写入 place 引用。

### map：地点搜索结果页（collection）

- 地址：`scrapemapsapi-ef4c1408@map=query=<URL编码查询>;language=...;region=...;lat=...;lng=...;radius_km=...;limit=1-20;cursor=...`。除 `query` 外均可省略；`lat` 与 `lng` 必须同时出现或同时省略；`limit` 默认 10。
- 输出：`data.items` 为 `[{ref, text}]` 的 place 引用集合；有后续页时 `links.next` 指向带新游标的同类型 map 地址，不预取下一页。
- 上游工具：`search_places`。`map` 不是上游独立实体，而是真实搜索结果的地址化封装，便于 Agent 从某个查询开始分页浏览候选；寻找单个地点时也可直接使用搜索能力，不必先构造 map。
- 说明：上游没有反向游标，因此只提供 `links.next`，不提供 `links.prev`。

### place：地点详情（object）

- 地址：`scrapemapsapi-ef4c1408@place=<URL编码值>`。值可以是 Place ID（`ChIJ...`）、CID（数字）、feature ID（`0x...:0x...`）或 Google Maps URL（含 `maps.app.goo.gl` 短链）。
- 输出：解析后的地点对象，含 `name`、`local_name`、`categories`、`rating`、`review_count`、`status`、`address`、`location {lat,lng}`、`plus_code`、`phone`、`website`、`opening_hours`（保留上游营业时间文本）、`timezone`、`description`、`features`、`booking_links`、`photos`、`ids {place_id,cid,feature_id,google_maps_url}` 等，缺失字段不伪造。`links.reviews` 指向该地点的评论集合（默认 `sort=relevant`、`language=en`），不预取评论。
- 上游工具：`get_place`；当输入是 Google Maps URL 时，先用 `resolve_place` 将其转换为地点标识，再调用 `get_place`。这就是“为完成同一项读取所必需的标识转换”，调用者不需要自己先解析 URL。
- 中间转换：解析 `format_place` 的标签行（`Categories:`、`Rating:`、`Location:`、`Hours...:`、`Features:`、`Booking:`、`Photos (...):`、`IDs:`、`Google Maps:` 等）。上游只展示前若干特色分组/条目、最多 3 张照片，适配器不补全被截断内容。

### reviews：地点评论分页（collection）

- 地址：`scrapemapsapi-ef4c1408@reviews=place=<地点标识>;sort=<relevant|newest|highest|lowest>;language=<翻译目标语言>;original=<原始语言>;limit=1-50;cursor=<游标>`。`place` 必填；`sort` 默认 `relevant`；`language` 默认 `en`；`limit` 默认 20。`reviews`/`review` 地址中的 `place` 必须是地点 ID、CID 或 feature ID，不接受 Maps URL。
- 输出：`data.items` 为该页评论的引用记录 `[{ref, text}]`，每个 `ref` 是单条 `review` 地址；`links.next` 为下一页（若上游返回游标）；`links.place` 指向地点详情。适配器不预取下一页或地点详情。
- 上游工具：`get_reviews`。中间转换：解析评论头、`- 5★ | 日期...: 正文`、`details:`、`owner reply:` 以及 `More reviews: ... cursor="..."`；正文与店主回复按上游规则分别截断到 600/200 字符。上游无 `prev` 游标，故不提供 `links.prev`。

### review：单条评论（object）

- 地址：`scrapemapsapi-ef4c1408@review=place=...;sort=...;language=...;original=...;limit=...;cursor=...;index=<从1开始的页内序号>`。前六个字段与 `reviews` 相同，`index` 必填。
- 输出：单条评论对象 `{rating, date, translated_from?, text, details?, owner_reply?}`；`links.place` 指向地点，`links.page` 指向其所属评论页。
- 上游工具：`get_reviews`。上游没有按评论 ID 读取单条评论的接口，且工具输出不包含评论 ID，因此 `review` 引用由“取得该页的参数 + 游标 + 页内序号”组成；解析时用相同参数重新取该页并选中对应序号。这是本适配器唯一的派生定位方式，前提是同一游标与参数下上游分页顺序保持稳定。
- 注意：单条评论不是独立上游实体，读取它需要重新取得所在评论页，会按上游计费规则消耗该页的评论读取额度。

## 上游工具与绑定关系

| 上游工具 | 用途 | 是否直接暴露 |
|---|---|---|
| `search_places` | 搜索地点候选；供搜索能力、`map` 使用 | 否 |
| `get_place` | 读取地点详情；供 `place` 使用 | 否 |
| `get_reviews` | 读取一页评论；供 `reviews`、`review` 使用 | 否 |
| `resolve_place` | 将 Google Maps URL 转为地点标识；仅 `place` 地址为 URL 时内部使用 | 否 |

`gateway.yaml` 中每个原生工具各绑定一个私有 `adapter_only` MCP 实例，全部登记在扩展 `scrapemapsapi-ef4c1408` 的 `mcp_sources` 下。`ctx.mcp.call` 均以只读原生工具名调用，不修改上游数据。

## 错误与边界

- 地址字段缺失、编码错误、未知对象类型或未知字段：抛出 `OBJECT_INVALID_REF`。
- 上游返回 `place_not_found` 或指定评论页内不存在该序号：抛出 `OBJECT_NOT_FOUND`。
- 上游返回 `missing_api_key` / `invalid_api_key`：抛出 `OBJECT_AUTH_REQUIRED`。
- 其余上游工具错误（额度不足、限流、上游不可用、格式解析失败等）：抛出 `OBJECT_UPSTREAM`，消息保留上游可读错误说明。搜索能力则统一返回 `ok: false` 与 `kind: 'api'`。
- 仅实现材料可证实的读取：不提供地点写入、评论写入、路线、地图瓦片或批量导出；跨地点比较、评论筛选分析、评分聚合等由 Agent 在取得对象或集合后自行处理。

## 部署与凭据要求

- 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段放入网关扩展目录并按平台要求加载；manifest 的 `id` 与 `gateway.yaml` 的 `extensions` 键均为 `scrapemapsapi-ef4c1408`。
- 上游为需要 API Key 的服务。运行环境必须提供环境变量 `SCRAPEMAPSAPI_API_KEY`（在 ScrapeMapsAPI 控制台创建）；仓库与本文件不包含任何实际凭据。`gateway.yaml` 通过 `env:SCRAPEMAPSAPI_API_KEY` 引用该变量，再传给 stdio 子进程。
- 绑定使用官方 npm 包 `scrapemapsapi-mcp@0.1.0`：`npx -y scrapemapsapi-mcp@0.1.0`。该 npm 包是 Python 包 `scrapemapsapi-mcp` 的启动包装，运行环境需要 Node.js（`npx`）以及 `uv`/`uvx`（或已安装并可运行的 Python 包）。也可按上游文档用 `uvx scrapemapsapi-mcp` 等方式启动替代包装，但需相应调整 `gateway.yaml`，本文件未使用该替代方式。
- 上游文档还提供带 OAuth 的远程 MCP 地址 `https://api.scrapemapsapi.com/mcp`；本适配器不采用该远程绑定，因为 `gateway.yaml` 的静态凭据占位只覆盖本任务所需的 API Key 方式，OAuth 流程未在本包中实现。
- 上游按调用计费：`search_places` 每个返回地点 1 credit，`get_place` 2 credits，`get_reviews` 每 2 条评论 1 credit，`resolve_place` 免费或 1 credit；错误不计费。部署账号需有可用额度。

## 未实测情况与假设

- 当前环境没有可用的 `SCRAPEMAPSAPI_API_KEY`，**未对真实上游执行联调或端到端读取验证**；所有请求/响应行为依据所给仓库源码与接口文档实现。
- 上游工具只保证返回紧凑文本，未提供机器可读的结构化 Schema。解析器依赖 `format_search`、`format_place`、`format_reviews`、`format_resolve` 的现有排版；若上游更改文案、分隔符或字段标签，解析可能失败并返回 `OBJECT_UPSTREAM`，需要同步调整解析规则。
- manifest 中的示例（包括公开的埃菲尔铁塔 Place ID 示例）用于展示可直接读取的地址格式，未在本环境实测其当前响应；真实 ID 的有效性、评论数量和分页游标均以上游返回为准。
- 单条评论的 `index` 定位假设同一游标与参数下上游页内顺序稳定；若上游分页顺序变化，旧引用可能指向其他评论或返回 `OBJECT_NOT_FOUND`。上游没有提供评论 ID 到单条评论的读取接口，因此没有实现更稳定的单条定位。
- 适配器不缓存、不重试、不合并多页，也不推断被上游截断的照片、特色或评论内容；额度、限流和上游可用性错误按上游返回原样转为错误。
