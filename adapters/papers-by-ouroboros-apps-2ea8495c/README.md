# Papers by Ouroboros 适配器

## 上游与地址

- 上游：Papers by Ouroboros，仓库 `LAHutchins91/papers-mcp`，修订版本 `831198f847afa98c9d8c5491ac21d00b1a262403`。
- 托管 MCP 地址：`https://papers.ouroborosapps.com/mcp`，传输方式为 Streamable HTTP。自托管时将该地址替换为自己的 `https://<host>/mcp`。
- 适配器 ID：`papers-by-ouroboros-apps-2ea8495c`。

## 业务对象

- `paper`：一篇真实论文，引用格式为 `papers-by-ouroboros-apps-2ea8495c@paper=<标识符>`，标识符可为 DOI、PMID、arXiv id 或 OpenAlex work id，例如 `papers-by-ouroboros-apps-2ea8495c@paper=10.1038/nature14539`。解析时调用上游 `get_paper`，返回其中的 `paper` 记录。
- `citation`：按样式生成的论文引文，引用格式为 `papers-by-ouroboros-apps-2ea8495c@citation=<样式>:<标识符>`，样式为 `apa`、`mla`、`chicago`、`bibtex`，例如 `papers-by-ouroboros-apps-2ea8495c@citation=apa:10.1038/nature14539`。解析时调用上游 `format_citation`。
- 论文对象通过 `links` 指向四种样式的引文；引文对象通过 `links.paper` 返回对应论文。
- 搜索能力调用上游 `search_papers`，返回的每条结果都是可继续解析的论文引用。仅当上游结果带有可用的 DOI、PMID、arXiv id 或 OpenAlex work id 时才生成引用。

## 部署

将 `gateway.yaml` 中的配置并入网关。四个上游工具各自绑定为独立的 MCP 源实例，且全部设置了 `adapter_only: true`；搜索通过适配器的 `gateway.search:papers-by-ouroboros-apps-2ea8495c` 引擎暴露，不直接暴露原始工具。

网关或运行环境需要提供变量 `PAPERS_AUTHORIZATION`，其值为 `Bearer ` 加有效的 Papers 访问令牌。该文件不包含任何实际凭据；不要将令牌直接写入 YAML。

## 凭据与访问条件

- 上游使用 OAuth 2.1，托管服务通过动态客户端注册和 PKCE 完成授权。
- 工具发现、`initialize`、`tools/list`、`ping` 不需要令牌，但所有业务工具调用都要登录。
- 托管服务还要求账户具备有效的 14 天试用或 Pro 订阅，否则调用会返回 403，适配器会将其归类为需要认证或订阅条件不满足。
- 本适配器不实现 OAuth 流程，只通过网关的 `Authorization` 请求头携带预先获得的访问令牌。没有令牌时无法读取任何论文、引文或搜索结果。
- 因此没有无凭据即可读取的公开动态数据示例，也没有可直接映射为公开 URL 搜索的纯配置方案。

## 未实测说明

本适配器依据给定修订版本的 README、`src/tools.ts` 和工具 Schema 编写，未在真实 OAuth 账户、试用或订阅环境下进行端到端实测。`get_paper` 返回的 `data.paper` 与 `format_citation` 返回的引文字段有明确的工具实现依据；节选未展示 `search_papers` 的完整返回结构，搜索实现兼容数组以及 `papers`、`results`、`works`、`items`、`hits` 等结果数组字段，并依赖论文记录中已有的标识符字段生成引用，字段不匹配时会跳过无法生成可靠引用的行。作者名拆分、标题保持原样等上游行为也可能需要人工复核。
