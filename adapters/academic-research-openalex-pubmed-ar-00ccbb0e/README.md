# Academic Research 适配器

## 身份与范围

- 适配器 ID：`academic-research-openalex-pubmed-ar-00ccbb0e`
- 上游平台：Apify 托管的远程 MCP 服务 `Academic Research (OpenAlex, PubMed, arXiv)`。
- 平台与适配器身份分离：Apify 只是运行平台，适配器身份、对象地址前缀和扩展配置键均使用上面的适配器 ID。
- 上游端点：`https://scrapecapy--academic-research-mcp-server.apify.actor/mcp`，传输方式为 Streamable HTTP。
- 上游服务按工具调用计费，且所有工具都要求 Apify 授权；没有无凭据可成功读取的公开示例。

## 业务能力

### 1. 搜索论文候选

入口导出搜索运行时 `gateway.search:academic-research-openalex-pubmed-ar-00ccbb0e`。

- 业务输入：
  - `query`：非空检索词。
  - `options.recallLimit`：希望返回的候选数量，默认 10，最大 100；不足时按上游实际结果返回。
  - `options.signal`：取消信号，调用前检查。
- 上游调用：
  - 网关源 `academic_research_search_all_sources`，对应上游原生工具 `search_all_sources`。
  - 参数为 `{ query }`。
- 输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
  - `text` 为单行文本，包含标题、年份、期刊或来源以及 DOI。
  - `ref` 形如 `academic-research-openalex-pubmed-ar-00ccbb0e@paper=doi:10.1038%2Fnature14539`，可直接交给对象读取，不依赖本次搜索。
- 必要中间转换：
  - 读取上游 `structuredContent`；没有时从 `content` 中取出文本并解析 JSON。
  - 递归查找带 DOI 的论文记录，兼容根数组、`results`、`items`、`papers`、分组对象等常见包装。
  - 从 `doi`、`DOI`、`doi_url`、`url` 以及 `ids`、`externalIds`、`identifiers`、`paper`、`metadata` 中的对应字段提取 DOI。
  - 只保留格式有效且可回查的 DOI；规范化后 URL 编码生成引用，按引用去重并截断到召回数。
  - 没有 DOI 的搜索结果不会作为候选返回，因为当前可验证的冷启动定位键只有 DOI。

### 2. 读取论文对象 `paper`

- 引用格式：`academic-research-openalex-pubmed-ar-00ccbb0e@paper=doi:<URL 编码的 DOI>`。
- 实际示例：`academic-research-openalex-pubmed-ar-00ccbb0e@paper=doi:10.1038%2Fnature14539`。
- 业务输入：引用地址中的 DOI；支持原始 DOI、`doi:` 前缀和 `https://doi.org/` 前缀，最终规范化为裸 DOI。
- 上游调用：
  - 网关源 `academic_research_paper_details`，对应原生工具 `paper_details`。
  - 参数为 `{ doi }`。
- 输出：`{ type: "paper", data, links: { citation_graph } }`。
  - `data` 为上游论文详情响应对象，不重写论文内容。
  - `links.citation_graph` 指向同一 DOI 的 `citation` 对象，供 Agent 按需继续读取；不会预取引用图谱。
- 错误：
  - 地址或 DOI 无效：`OBJECT_INVALID_REF`。
  - 上游明确返回鉴权失败：`OBJECT_AUTH_REQUIRED`。
  - 上游明确返回不存在：`OBJECT_NOT_FOUND`。
  - 空响应、非 JSON、非对象或上游错误封装：抛出错误，不作为论文对象返回。

### 3. 读取引用图谱对象 `citation`

- 引用格式：`academic-research-openalex-pubmed-ar-00ccbb0e@citation=doi:<URL 编码的 DOI>`。
- 实际示例：`academic-research-openalex-pubmed-ar-00ccbb0e@citation=doi:10.1038%2Fnature14539`。
- 业务语义：以给定 DOI 论文为根的引用图谱；不把图中的单条边猜测成不可回查的地址。
- 业务输入：引用地址中的 DOI。
- 上游调用：
  - 网关源 `academic_research_citation_graph`，对应原生工具 `citation_graph`。
  - 参数为 `{ doi }`。
- 输出：`{ type: "citation", data, links: { paper } }`。
  - `data` 为上游引用图谱响应对象。
  - `links.paper` 指回根论文对象；不预取根论文。
- 错误处理与论文对象一致。

## 未实现为业务能力的内容

上游 README 还列出了 `search_papers`、`search_pubmed`、`search_preprints`。这些工具没有对应的独立业务对象需求，未在网关中绑定，也不逐个包装成工具。统一搜索由 `search_all_sources` 承担；调用者不需要先获取 OpenAlex、PubMed 或 arXiv 的内部 ID。

## 部署与凭据

1. 在 `gateway.yaml` 的 `search.sources` 中已为三个实际使用的原生工具分别建立私有 `adapter_only` 绑定；调用时使用源键名，而不是上游工具名。
2. 设置环境变量 `APIFY_AUTHORIZATION`。上游要求请求头为 `Authorization: Bearer <Apify API 令牌>`，因此环境变量值必须包含 `Bearer ` 前缀，例如 `Bearer <YOUR_APIFY_API_TOKEN>`，不要把真实令牌写入仓库或 YAML。
3. 令牌从 Apify Console 的账户集成页面获取。缺少、失效或额度不足时，搜索会返回失败结果，对象读取会抛出鉴权或上游错误。
4. 三个源共享同一远程端点和授权头，超时设为 60 秒；单次调用可能产生 Apify 平台费用。
5. 确保网关运行环境能够访问 `scrapecapy--academic-research-mcp-server.apify.actor` 的 HTTPS 端点，并已提供 `index.mjs` 所需的 ESM 运行环境；代码没有第三方依赖。

## 未实测与联调注意

- 本次材料只有服务清单、端点、鉴权说明和工具名称，没有提供上游各工具的输入输出 JSON Schema，也没有可用的 Apify 凭据。
- 因此实现未对线上服务实测。调用参数名 `query`（搜索）和 `doi`（详情、引用图谱）以及上游返回结构是根据材料中的检索和 DOI 定位语义实现的最小接口；部署前必须用真实令牌联调确认。若实际字段名不同，当前实现会明确失败，不会伪造论文或引用数据。
- `search_all_sources` 的实际结果分组、分页上限、计费方式和超时表现未验证；当前只解析本次响应中带 DOI 的论文，不假设存在可用的后续分页工具。
- `citation_graph` 返回的是对象还是其他包装、是否包含完整边列表未验证；当前只接受可解析的 JSON 对象并原样返回，不推断单条引用的独立标识。
- 示例 DOI `10.1038/nature14539` 为真实 DOI 格式，用于说明可冷启动读取的地址形式；在未配置有效授权前，不能声称这些示例已成功返回数据。
