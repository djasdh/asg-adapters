# Movie Scene Map 适配器

适配器 ID：`movie-scene-map-18e33504`（与 manifest 的 `id` 一致）。网关扩展键使用符合键名约束的 `movie_scene_map_18e33504`。

## 上游与地址

- 上游：Movie Scene Map MCP，仓库 `Flightmussy/moviescenemap-mcp`，服务标识 `com.moviescenemap/filming-locations`。
- 远端地址：`https://moviescenemap.com/mcp`，Streamable HTTP，无状态，只读。
- 旧地址 `https://thefilmmap.com/mcp` 也可用，但本适配器固定使用新地址。
- 数据来自 Wikidata 及上游标注的其他来源，许可为 CC0；本适配器只读取，不调用写操作。
- 业务地址由网关按首个 `@` 分发，适配器收到的地址形如 `title=...` 或 `place=...`。完整引用示例：`production@title=Inception`、`location@place=Paris`。

## 提供的能力

- `production`：通过 `where_was_it_filmed` 按作品标题读取。地址为 `production@title=<URL 编码的标题>`。
- `location`：通过 `what_was_filmed_here` 按地点名称读取。地址为 `location@place=<URL 编码的地点名称>`。
- 搜索：`gateway.search:movie-scene-map-18e33504`，同时调用 `search_productions` 与 `search_locations`，返回可解析的 `production@title=...` 或 `location@place=...` 引用。召回数量由 `options.recallLimit` 在本地截取，最大 50，默认 10；上游没有返回分页信息，因此本适配器不提供翻页。
- 作品类型可能包含电影、剧集、游戏、动漫、漫画；上游通过记录字段区分拍摄地（filmed at）与故事设定地（set in），本适配器原样返回上游对象，不自行改写关系。

## 凭据要求

无需账号、API Key 或额外请求头，公开端点可直接读取。`gateway.yaml` 中没有 `env:` 密钥占位，也没有 YAML 锚点。

## 部署

- 不需要构建或安装依赖：将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入适配器目录即可。
- `gateway.yaml` 的 `mcp_sources` 只使用 `type: mcp`，每个上游工具单独绑定一个实例，并全部标为 `adapter_only: true`；没有使用 URL 搜索快捷映射。
- 入口文件为单文件 ESM，只通过 `ctx.mcp.call` 访问上游，没有其他网络调用、文件访问或第三方依赖。

## 未实测情况

本适配器未在联网环境实际调用上游端点，以下内容依据公开 README 与注册表信息编写：

- 工具名称与 `title`、`place`、`query` 参数名按公开文档中的工具语义和提示参数确定，未通过实时 `tools/list` 验证。
- 上游文档说明成功调用会同时返回 `structuredContent` 和 JSON 文本；实现优先读取 `structuredContent`，否则解析文本。搜索结果数组的包裹键名未在材料中给出，因此对 `results`、`items`、`productions`、`locations`、`matches`、`records` 及顶层数组做了兼容提取。
- 示例 `Inception` 与 `Paris` 依据文档中的工具用途选取，未在本次生成时验证其当前返回内容。若上游调整工具 Schema 或响应字段，可能需要更新参数名和结果提取逻辑。
- 未验证上游是否支持取消信号；实现尊重调用方的查询校验与本地召回限制，但不额外向上游传递未文档化的参数。
