# UCSC 参考基因组适配器

适配器身份为 `ucsc-genome-browser-reference-genomi-19791ca1`，与上游所在平台 GitHub 的身份分开。对外只提供参考基因组的搜索与对象读取，不暴露上游内部工具名或参数拼装过程。

## 业务输入与输出

### 搜索

- 输入：查询词 `query`，例如 `human`、`hg38`、`mouse`；可选召回数 `options.recallLimit`，默认 10，最大 50。
- 输出：`{ok, latencyMs, results}`。每条结果包含可直接读取的 `ref`，格式为 `ucsc-genome-browser-reference-genomi-19791ca1@genome=<id>`，以及单行 `text`。
- 查询词按空白拆分，所有词都必须命中基因组标识、描述、学名或模式生物字段。排序优先精确标识、标识前缀、标识包含，再到其他字段命中。

### genome 对象

- 地址：`ucsc-genome-browser-reference-genomi-19791ca1@genome=<id>`，例如 `ucsc-genome-browser-reference-genomi-19791ca1@genome=hg38`。
- 输入：精确基因组标识。`resolve` 不依赖之前的搜索或会话，会直接读取上游列表并按标识精确匹配；不会把近似匹配的第一项当作目标。
- 输出：`{type: "genome", data}`，`data` 保留上游条目字段，并保证含 `genome` 标识。未知地址抛 `OBJECT_INVALID_REF`，不存在抛 `OBJECT_NOT_FOUND`。

## 上游工具与中间转换

- 网关绑定的原生工具：`list_genomes`，私有源名为 `ucsc_list_genomes`，通过远端 Streamable HTTP MCP 端点访问。
- `index.mjs` 仅通过 `ctx.mcp.call('ucsc_list_genomes', {})` 读取上游。
- 响应解析：优先使用 `structuredContent`，否则解析首个文本内容块中的 JSON；`isError` 响应转为错误。若存在 `data` 或 `result` 包裹则逐层解包。
- 列表归一化：兼容顶层数组、按基因组标识索引的对象，以及 `ucscGenomes`、`genomes`、`items`、`results` 键。条目标识依次从映射键、`db`、`genome`、`id`、`name`、`ucscGenome`、`assembly` 中取得，并限制为可作为地址片段的字符。
- 搜索是本地过滤与排序，不额外调用上游；不预取染色体、序列或轨道等其他对象。

## 部署

- 按 ASG V1 扩展包放置 `asg-extension.json`、`index.mjs`、`gateway.yaml`，无第三方依赖。
- `gateway.yaml` 中 `search.sources.ucsc_list_genomes` 绑定远端 MCP 工具 `list_genomes`，`extensions` 的键严格等于 manifest 的适配器 ID，且 `mcp_sources` 引用该源。
- 搜索入口身份为 `gateway.search:ucsc-genome-browser-reference-genomi-19791ca1`，与 manifest 的 `search_engines[].id` 一致。

## 凭据要求

- 给定注册信息未声明认证要求，也未提供凭据；当前配置不带认证头。
- 若实际部署时远端要求鉴权，应由网关运维在传输配置中增加 `env:变量名` 形式的请求头占位，不要把实际密钥写入本包。

## 未实测与边界

- 本包未联网调用远端，未实测确认上游工具名、空对象入参、响应包裹键名及示例 `hg38` 是否存在；这些以公开注册卡片对参考基因组能力的描述为依据实现。
- 若远端实际工具名不同，需要同步调整 `gateway.yaml` 的 `tool` 和 `index.mjs` 的私有源名映射。
- 染色体、DNA 序列和注释轨道未实现：给定材料没有可查证的工具名、参数或响应 Schema，因此不猜测接口，也不生成不可解析的引用。
