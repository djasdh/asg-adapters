# MapExporter Google Maps 适配器

适配器身份为 `mapexporter-google-maps-b9a0225c`，与上游平台身份分开。它把 MapExporter 的 Google Maps MCP 工具映射为 ASG 可独立寻址的业务对象，并提供一个地点搜索入口。

## 上游与地址

- 上游注册名：`app.mapexporter/mapexporter`（MapExporter Google Maps）。
- 上游仓库：`https://github.com/Elvarenti/google-maps-scraper-mcp`。
- 托管 MCP 地址：`https://mapexporter.app/mcp`。
- 本网关采用 npm stdio 包 `google-maps-scraper-mcp@1.0.0`；该包是托管服务的无依赖代理，实际检索、校验和配额统计均在 MapExporter 服务端完成。
- 原生工具：`search_places`、`list_reviews`、`list_photos`。适配器只调用这些读取工具。

## 部署与凭据

运行环境需要 Node.js 18.3 或更高版本、可执行 `npx` 的网络环境，以及环境变量 `MAPEXPORTER_API_KEY`。该密钥以 `maps_` 开头，需在 MapExporter 的 API 控制台创建；请只在网关运行环境中设置，不要写入仓库或配置文件。`gateway.yaml` 中仅使用 `env:MAPEXPORTER_API_KEY` 占位。

上游文档说明：`tools/list` 不需要密钥，但任何 `tools/call` 都需要密钥。因此本适配器的所有对象读取和搜索都需要先配置该环境变量；未配置或密钥无效时，对象解析会抛出 `OBJECT_AUTH_REQUIRED`，搜索入口返回 `kind: "auth"` 的失败结果。免费计划每月包含 100 次请求，每个成功的上游工具调用计一次；失败调用不计费。由于 `review` 和 `image` 的解析各需要一次 `search_places` 加一次关联工具调用，它们每次解析会消耗两次请求。

## 对象与定位方式

上游只提供按关键词调用 `search_places`，没有按 `fid` 直接获取地点的工具；`list_reviews` 和 `list_photos` 则必须接收 `fid`。因此地点及其关联对象使用“查询 + 结果序号”作为地址组件，由适配器隐藏重新检索和 `fid` 转换过程：

- `map=<查询>|pg=<1-10>`：调用一次 `search_places`，返回查询快照；`items` 是按顺序排列的地点引用，`pg` 表示收集的结果页数（每页约 20 个地点），不是页索引。
- `place=<查询>|i=<地点序号>|pg=<1-10>`：重新检索该查询并取第 `i` 个地点，返回上游地点字段。
- `review=<查询>|i=<地点序号>|r=<评价序号>|pg=<1-10>`：先定位地点取得 `fid`，再调用 `list_reviews` 默认返回的第一页并取第 `r` 条，同时通过 `links.place` 关联回地点。
- `image=<查询>|i=<地点序号>|r=<照片序号>|pg=<1-10>`：先定位地点取得 `fid`，再调用 `list_photos` 默认返回的照片并取第 `r` 条，同时通过 `links.place` 关联回地点。

查询在地址中按 URI 编码，序号均从 0 开始。例如 `mapexporter-google-maps-b9a0225c@place=pizza%20in%20Brooklyn|i=0|pg=1` 可从冷启动直接解析，不依赖之前的搜索或会话。`review` 与 `image` 的 `r` 只覆盖本次默认返回的集合，不代表上游的全部评价或照片。

## 搜索入口

`provides` 包含 `search`，搜索入口 ID 为 `gateway.search:mapexporter-google-maps-b9a0225c`。每次搜索调用一次 `search_places`（查询词、`page=1`），返回单行文本的候选结果和可解析的 `place` 引用；`options.recallLimit` 控制候选数量，默认最多 10 条、上限 50 条。空关键词返回 `validation` 错误，上游失败返回 `api` 或 `auth` 错误。

## 实测与限制

- 构建环境中没有可用的 `MAPEXPORTER_API_KEY`，因此没有进行真实的联网调用验证；以上实现依据所给 README、注册表和包元数据编写。
- `place` 的字段名称依据 README 列举的字段建模，未列出的字段通过 `additionalProperties` 保留；`review` 与 `image` 未在所给材料中给出完整字段表，适配器只校验对应数组并原样透传单条记录，完整字段应以实际 `tools/list` 返回的 Schema 为准。
- 上游 `list_reviews` 的 `next_cursor` 分页未暴露到地址中；当前只支持默认第一页评价，照片也只支持默认批次，不支持 `sort_by`、`max_results` 或游标翻页。
- 引用依赖搜索结果顺序：同一查询的排名变化、结果增减或新评价出现都可能导致同一序号指向不同记录。这是上游缺少按地点读取工具时为保证“已知引用可冷启动读取”所作的取舍。
- `search_places` 的 `page` 是收集页数而非页索引；`map` 的 `pg` 增大时结果是累计集合，不提供下一页/上一页链接。
