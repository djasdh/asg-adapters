# StrictScore 适配器（strictscore-71177fa7）

## 定位

本适配器只提供只读业务原子能力：

- 一次搜索返回 `coin` 候选引用。
- 一次 `resolve` 读取一个指定对象，不预取关联对象，不把上游 16 个工具逐个暴露为业务能力。
- 所有上游访问都经过 `ctx.mcp.call`。

StrictScore 的 MCP 研究发现工具需要 Pro 或 Enterprise 的 Bearer API Key；无密钥时上游只公开工具发现、指南和提示模板，不能通过研究工具读取资产或市场数据。因此本适配器没有无凭据即可成功的对象示例。Manifest 中的示例使用文档出现的真实 slug，但实际读取仍需要有效密钥。

## 搜索能力

- 引擎 ID：`gateway.search:strictscore-71177fa7`
- 引擎名称：`strictscore-71177fa7`
- 业务输入：`query`，资产名称或 ticker，去除首尾空白后长度 1–64。
- 召回数：使用 `options.recallLimit`，截断到 1–20；未提供时使用 10。
- 上游工具：`search_coins`，参数为 `{query, limit}`。
- 中间转换：从上游结构化响应中递归收集带非空 `slug` 的对象，按 `slug` 去重；每个候选生成 `strictscore-71177fa7@coin=<urlencoded slug>`。候选文本是原始候选对象的单行 JSON，最多 600 个字符。
- 业务输出：`{ok:true, latencyMs, results:[{ref, text}]}`；失败时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。
- 取消：调用前及收到上游结果后检查 `options.signal.aborted`；`ctx.mcp.call` 的契约未提供取消参数，因此无法中途取消已经发出的上游调用。

## 对象与地址

| 对象类型 | 地址格式 | 业务输入 | 上游工具 | 中间转换与输出 |
| --- | --- | --- | --- | --- |
| `coin` | `strictscore-71177fa7@coin=<slug>[?locale=<语言>]` | 资产 slug；可选 `locale`，仅允许 `en fr de es pt ko ja id tr vi` | `get_coin_analysis` | 传 `{slug}`，有 `locale` 时追加 `locale`；返回原始结构化分析作为 `data`，并提供 `pillar_evidence`、`price_scenarios`、`quantum_readiness`、`coin_news` 四个关联引用 |
| `pillar` | `strictscore-71177fa7@pillar=<slug>` | 资产 slug，不接受其他查询参数 | `get_pillar_evidence` | 传 `{slug}`；原始结构化结果作为 `data`，并提供 `coin` 关联 |
| `scenario` | `strictscore-71177fa7@scenario=<slug>` | 资产 slug，不接受其他查询参数 | `get_price_scenarios` | 传 `{slug}`；原始结构化结果作为 `data`，并提供 `coin` 关联 |
| `quantum` | `strictscore-71177fa7@quantum=<slug>` | 资产 slug，不接受其他查询参数 | `get_quantum_readiness` | 传 `{slug}`；原始结构化结果作为 `data`，并提供 `coin` 关联 |
| `market` | `strictscore-71177fa7@market=current` | 固定值 `current`，不接受其他查询参数 | `get_market_health` | 传 `{}`；原始结构化市场健康快照作为 `data` |
| `news` | `strictscore-71177fa7@news=<slug>[?days=<天数>&limit=<条数>]` | 资产 slug；可选 `days` 为 1–90 的整数，`limit` 为 1–50 的整数；未提供的参数不发送，由上游使用默认值 | `get_coin_news` | 传 `{slug}` 及已提供的 `days`、`limit`；原始结构化新闻结果作为 `data`，并提供 `coin` 关联 |

所有示例地址都指向真实文档 slug（如 `bitcoin`、`ethereum`、`starknet`）或固定市场对象；读取时仍需要 Strictscore 的有效密钥和覆盖该资产的订阅。对象返回 `links` 时不预先读取链接目标。

## 响应解析与错误

- `resolve` 返回 `{type, data, links?}`。
- `data` 直接采用上游 `structuredContent`；若不存在，则解析第一个 `type` 为 `text` 的内容块中的 JSON。结构化数据缺失或无法解析时抛出 `UPSTREAM_ERROR`。
- 地址类型、编码、长度、参数名、参数范围或语言不合法时抛出 `OBJECT_INVALID_REF`。
- 上游工具返回 `isError` 或调用抛错时，根据错误文本映射：鉴权、密钥、订阅或计划相关错误为 `OBJECT_AUTH_REQUIRED`；未找到、无分析、未知或无效 slug 为 `OBJECT_NOT_FOUND`；其他为 `UPSTREAM_ERROR`。
- 地址中的 slug 会进行 URL 解码并限制为 1–100 个字符；`days`、`limit` 和 `locale` 使用上游文档列出的取值约束。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 与网关配置合并部署。
2. 将 `gateway.yaml` 中的 `search`、`extensions` 片段合并到现有网关配置；它只使用本适配器的 7 个私有 `adapter_only` 源。
3. 通过进程环境提供 `STRICTSCORE_AUTHORIZATION`。其值必须是完整的 HTTP 授权头值：`Bearer <StrictScore API Key>`。密钥从 StrictScore 的 API Keys 页面创建，不要写入 YAML、源码或日志。
4. 重新加载网关后，使用带有效密钥的环境验证 `coin`、`pillar`、`scenario`、`quantum`、`market`、`news` 以及搜索。

`gateway.yaml` 中的 `Authorization` 使用 `env:STRICTSCORE_AUTHORIZATION` 整值占位；这样环境变量中保存的是完整的 `Bearer ...` 头值。不要把真实密钥替换进配置文件。

## 凭据、配额与限制

- 上游端点：`https://strictscore.com/api/mcp`，Streamable HTTP，只读。
- 研究工具要求 Pro 或 Enterprise 的 MCP assistant key；REST 资格是另一项能力，本适配器不暴露 REST。
- 文档列出的 MCP 配额：Pro 每分钟 30 次、每天 300 次；Enterprise 每分钟 120 次、每天 10,000 次。配额按账户跨密钥计算，研究额度与请求限额分离。
- 401 表示缺少或无效授权；403 需要检查计划和密钥用途；429 应按 `Retry-After` 等待。适配器不重试、不换密钥、不绕过限流。
- 搜索只返回上游 `search_coins` 的候选；不自动选择首项，不猜测 slug，不把近似匹配交给下游。只有拿到候选引用后才调用 `coin` 或其他对象。
- 关联对象只通过 `links` 提供；是否读取、比较、筛选、分析或导出由调用方决定。

## 未实测说明

本交付未实际调用 StrictScore：任务材料没有提供可用密钥，也没有执行网络探针。以下内容依据上游仓库文档、工具参考和适配器源码中的公开证据实现：

- `search_coins`、`get_coin_analysis`、`get_pillar_evidence`、`get_price_scenarios`、`get_quantum_readiness`、`get_market_health`、`get_coin_news` 的工具名与输入参数已由文档核对。
- 上游响应中的精确字段结构未在材料中逐项给出，因此 `data` 原样保留结构化响应；搜索候选通过“带 `slug` 的对象”这一通用规则提取，未依赖未证实的响应键名。
- 错误码分类依赖工具错误文本中的关键词；若网关把 HTTP 状态或鉴权错误转换成不同文本，可能需要按实际网关行为调整匹配。
- 所有对象示例在无密钥时会返回鉴权失败，而非成功数据；这是上游访问控制的结果，不是适配器伪造了空对象。
