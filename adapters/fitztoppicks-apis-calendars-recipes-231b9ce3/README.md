# FitzTopPicks 世界地点、食谱与坐标适配器

适配器 ID：`fitztoppicks-apis-calendars-recipes-231b9ce3`

上游是 FitzTopPicks 的远程 MCP 服务，Streamable HTTP 地址为 `https://mcp.fitztoppicks.com/mcp`。本适配器只暴露业务原子读取能力和一个地点搜索能力，不把上游工具逐个包装成业务能力。

## 文件与部署

- `asg-extension.json`：V2 扩展清单，声明 `recipe`、`place`、`location` 三种对象和地点搜索能力。
- `index.mjs`：单文件 ESM，导出 `resolve` 与 `engine`，不依赖 npm 包。
- `gateway.yaml`：把四个上游 MCP 工具分别绑定为私有 `adapter_only` 数据源，并只归入当前扩展。
- 部署时四个文件按平台要求放入同一扩展包；`gateway.yaml` 的扩展键与清单的 `adapterId` 完全一致，`mcp_sources` 均来自 `search.sources`。

## 业务对象

### recipe

- 业务输入：`@recipe=` 后接 URL 编码的一条或多条食材文本；多行用编码换行分隔。每条需为 1-300 字符，单次最多 100 条。
- 上游工具：`parse_ingredients`。
- 中间转换：地址解码后去除空行并拆分；只有一行时调用参数 `{ "line": "..." }`，多行时调用参数 `{ "lines": ["...", "..."] }`。
- 业务输出：`{ "type": "recipe", "data": <上游解析结果> }`。
- 示例：`fitztoppicks-apis-calendars-recipes-231b9ce3@recipe=2%20cups%20flour`。

### place

- 业务输入：`@place=<geonameId>`，必须是正整数 GeoNames ID。
- 上游工具：`place_details`。
- 中间转换：提取并校验整数字符串，转成数字后调用 `{ "geonameId": 5128581 }`。
- 业务输出：`{ "type": "place", "data": <上游地点详情> }`。
- 找不到地点时抛出带 `OBJECT_NOT_FOUND` 的错误；无效引用抛出 `OBJECT_INVALID_REF`。
- 示例：`fitztoppicks-apis-calendars-recipes-231b9ce3@place=5128581`。

### location

- 业务输入：`@location=` 后接 URL 编码的坐标文本，长度 1-200 字符；支持上游可识别的十进制、度分秒、UTM、MGRS、Plus Code 等格式。
- 上游工具：`convert_coordinates`。
- 中间转换：解码并去除首尾空白，调用 `{ "input": "<坐标文本>" }`，不指定 `to`，由上游返回默认的多种坐标格式。
- 业务输出：`{ "type": "location", "data": <上游坐标转换结果> }`。
- 示例：`fitztoppicks-apis-calendars-recipes-231b9ce3@location=40.7128%2C-74.0060`。

## 搜索能力

- 引擎：`gateway.search:fitztoppicks`，与清单中的 `search_engines[].id` 一致。
- 业务输入：搜索词 `query`，去空白后 1-100 字符；`options.recallLimit` 控制候选数，默认 8，最大 50。
- 上游工具：`find_city`。
- 中间转换：调用 `{ "q": "<查询词>", "limit": <候选数上限> }`；从返回 JSON 的常见数组字段中提取地点候选，读取 `geonameId` 及名称、行政区、国家、人口等常见字段。每个候选生成可直接冷启动读取的 `place=<geonameId>` 完整引用，`text` 保持单行。
- 业务输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 搜索只覆盖地点；食谱和坐标对象通过明确地址直接读取，不伪装成搜索结果。

## 关于 api 对象

上游文档和工具清单中没有可通过 `ctx.mcp.call` 只读列出 API 目录或 API 元数据的工具，因此未声明 `api` 对象，避免用静态表或伪造接口冒充上游数据。

## 凭据、配额与错误

- 必需凭据：无。上游允许匿名调用，但按网络有每日免费额度和短时突发限制；额度用尽或触发限流时，上游错误会作为 `UPSTREAM_RATE_LIMITED` 或 `UPSTREAM_ERROR` 抛出，搜索返回 `ok: false`。
- 上游也支持可选的 Zyla API Hub 密钥，但本适配器不配置该密钥，以免部署时依赖额外环境变量；仅使用匿名免费额度。
- `recipe`、`place`、`location` 的解析结果原样放在 `data` 中；适配器不缓存、不预取关联对象，也不导出或分析数据。

## 未实测情况

- 编写过程未联网调用上游，也未在真实网关上加载测试；工具名和输入参数来自任务提供的上游源码节选与 Schema。
- `find_city` 的返回字段名未在节选中完整给出，`index.mjs` 对常见地点数组字段和常见地名字段做了兼容提取；若线上响应使用未覆盖的字段名，搜索可能返回空结果，需要按真实响应补充映射。
- `place_details` 的“未找到”和 `convert_coordinates` 的“坐标无效”依赖上游错误文本分类；若线上错误措辞不同，会表现为通用上游错误而不是专门的错误码。
