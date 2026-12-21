# research-pubmed-arxiv-clinicaltrials-ad9ccf13

## 上游与范围

- 上游：`imbertjules/research-papers-mcp-server`，MCP 服务地址为 `https://capable-coach--research-papers-mcp-server.apify.actor/mcp`，传输方式为 Streamable HTTP。
- 本适配器只绑定两个只读检索工具：`search_pubmed` 和 `search_arxiv`。
- 提供 `citation`（PubMed 文献引用）和 `paper`（arXiv 预印本）两种对象，地址由适配器生成，不把上游工具名或平台地址当作对象地址。
- `search_clinical_trials` 未绑定。虽然上游提供该工具，但本次允许的对象只有 `citation` 和 `paper`，没有可准确承载临床试验记录的独立对象类型，因此没有把它硬映射成这两种之一。

## 凭据与费用

- 上游要求 Apify API token，作为 `Authorization` 请求头发送，格式为 `Bearer <token>`。
- 网关配置使用 `Authorization: "env:APIFY_AUTHORIZATION"`，因此部署时的环境变量 `APIFY_AUTHORIZATION` 应设置为 `Bearer <你的 Apify API token>`，不要只填 token 本身。
- 本仓库不包含任何实际凭据。
- 上游按返回结果计费，PubMed、arXiv、临床试验结果均可能产生费用；检索前请确认账号额度。

## 部署

1. 设置环境变量 `APIFY_AUTHORIZATION`，值为 `Bearer <Apify API token>`。
2. 按 `gateway.yaml` 中 `search.sources` 的配置启动网关，并加载扩展 `research-pubmed-arxiv-clinicaltrials-ad9ccf13`。
3. 两个 source 实例分别绑定一个原生工具，`ctx.mcp.call` 使用实例键 `research_pubmed_ad9ccf13` 和 `research_arxiv_ad9ccf13`。

## 对象与冷启动

- `research-pubmed-arxiv-clinicaltrials-ad9ccf13@citation=27633186`
  - 将 PMID 转成查询 `27633186[pmid]` 调用 `search_pubmed`，从结果中取 PMID 相同的记录。
- `research-pubmed-arxiv-clinicaltrials-ad9ccf13@paper=1706.03762`
  - 将 arXiv ID 转成查询 `id:1706.03762` 调用 `search_arxiv`，从结果中取归一化后 arXiv ID 相同的记录。
- 两者都不依赖此前的检索、工具列表或会话，只要上游检索工具能按该精确查询返回对应记录即可冷启动。
- 返回的 `data` 是上游原始记录，不做字段伪造；未找到时抛出 `OBJECT_NOT_FOUND`，地址格式错误时抛出 `OBJECT_INVALID_REF`，上游返回鉴权错误时标记为 `OBJECT_AUTH_REQUIRED`。

## 检索能力

- 引擎 ID：`gateway.search:research-pubmed-arxiv-clinicaltrials-ad9ccf13`。
- 一次检索并行调用 `search_pubmed` 与 `search_arxiv`，分别输出 `citation` 与 `paper` 引用。
- 只向两个上游工具传入 `query`；没有传入未在材料中确认的日期、数量、排序或临床试验过滤参数。
- `options.recallLimit` 只用于截断合并后的结果数量，不会扩大上游默认返回条数；如果上游默认条数小于该值，实际结果会更少。
- 单个来源失败但仍有一个来源成功时，返回成功来源的结果；两个来源都失败时返回 `ok: false` 和错误信息。

## 未实测与已知限制

- 未实测：交付环境没有 Apify 凭据，因此没有向真实上游发起调用，也没有验证具体返回字段名、默认每页数量、限流和错误文本。
- 工具入参只使用了材料可确认的 `query` 概念；`query` 字段本身依据工具的检索语义使用，精确参数约束仍需在配置好凭据后验证。
- 结果提取兼容 `structuredContent`、文本内容中的 JSON，以及 `results`、`articles`、`papers`、`items`、`data` 数组；记录匹配兼容常见大小写与下划线/驼峰字段名。若上游实际响应结构不同，对象定位会失败而不是伪造数据。
- arXiv 地址支持新式 ID（如 `1706.03762`，可带版本号），不支持旧式 `archive/YYMMNNN` 地址。
- 检索文本从常见标题、摘要、作者、期刊/分类等字段拼接；字段缺失时退化为记录 JSON 的单行截断表示。
- 仅实现只读操作，不调用任何写工具。
