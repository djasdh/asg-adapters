# SEC EDGAR 申报检索适配器

## 上游与能力

- 上游：Bosco Labs 的 SEC EDGAR 数据 MCP，仓库 `Bosco-Labs/bosco-labs-data`，远程端点 `https://api.boscolabs.dev/mcp`。
- 本适配器仅绑定并调用 `search_sec_filings`，提供：
  - `filing` 对象：以带连字符的 18 位 SEC accession number 作为地址，例如 `sec-edgar-filings-insider-trades-13f-77bdd52e@filing=0000320193-23-000106`。解析时通过上游按 accession 查询并校验返回记录，不会凭空构造对象。
  - 搜索入口 `gateway.search:sec-edgar-filings-insider-trades-13f-77bdd52e`：调用同一上游工具，只返回能在响应中找到真实 accession number 的 filing 候选。

## 地址与部署

- 网关片段位于 `gateway.yaml`，远程 HTTP MCP 源为 `sec_edgar_search_filings`，超时 30 秒。
- 需要设置环境变量 `BOSCOLABS_API_KEY`。按网关的 `env:NAME` 占位语义，该变量的值应为完整的请求头值，即 `Bearer <Bosco Labs API key>`。本文件不包含任何实际凭据。
- 该远程端点需要 Bosco Labs API key 并消耗额度。上游 README 说明免费 MCP 为 `/mcp/free`，仅含 LEI 查询和 SEC ticker/名称到 CIK，不包含本适配器使用的 `search_sec_filings`；也可通过 OAuth 登录或 x402 方式使用付费端点，但本适配器只配置了 Bearer 环境变量方式。

## 实现说明与未实测事项

- 未连接真实上游进行实测，也未在网关中执行端到端验证。代码依据已知工具名、MCP 工具结果形态和 accession number 格式编写。
- 上游未提供该工具的完整输入 Schema 证据。解析仅发送最小参数 `{ query: accession }`；搜索入口额外发送 `limit`。若上游实际参数名或结果字段不同，需要按真实 Schema 调整。
- 仅读取 `structuredContent` 或文本内容中的 JSON；若上游返回无法解析的纯文本或 Markdown，会按上游错误处理，而不是伪造申报对象。
- 对于上游返回的 401/403、鉴权或额度相关错误，会映射为 `OBJECT_AUTH_REQUIRED` 类错误；其他上游错误映射为 `OBJECT_UPSTREAM`。未找到精确 accession 时返回 `OBJECT_NOT_FOUND`。
- 仅实现只读工具 `search_sec_filings`。上游列出的其他工具（内部人交易、13F/持股、财务数据、公司筛选和查询规划）没有足够的参数与返回结构证据，因此未声明对应对象或搜索能力。
