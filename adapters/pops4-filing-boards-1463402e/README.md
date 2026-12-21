# POPS4 Filing Boards 适配器

- 适配器 ID：`pops4-filing-boards-1463402e`
- 上游：POPS4 Filing Boards，仓库 `https://github.com/HuangGoodmanAgency/filing-boards`
- MCP 地址：`https://www.pops4.com/boards/mcp`（Streamable HTTP）
- 对象：`company`，地址格式为 `pops4-filing-boards-1463402e@company=<查询词>`，例如 `pops4-filing-boards-1463402e@company=PEP`、`pops4-filing-boards-1463402e@company=Hoka`
- 搜索：`gateway.search:pops4-filing-boards-1463402e`，按公司名称、股票代码、CIK 或品牌查询

## 上游与能力依据

上游公开说明将 POPS4 Filing Boards 描述为基于美国 SEC 申报的公开表格与公司卡片服务，并明确列出公开 MCP 工具 `get_company_performance`：可询问 SEC 申报公司或品牌；品牌名可返回对应母公司，名称有歧义时返回候选。

当前材料只给出上述一个 MCP 工具名，没有给出其他 MCP 工具清单或各对象的独立工具文档，因此本适配器只实现可由该工具查证的公司查询对象，不声明 `filing`、`answer`、`event` 等缺少接口证据的对象。查询参数使用 `q`，依据是说明中的 `ask.json?q=PEP` 及同一问答能力描述；上游未提供 `get_company_performance` 的入参 Schema 时，这一映射属于待实测假设。

## 部署

将 `gateway.yaml` 合入网关配置。该片段声明一个 `mcp` 源 `pops4_filing_boards_company`，仅绑定原生工具 `get_company_performance`，使用远端 HTTP 传输，超时 30 秒；适配器包以 `index.mjs` 为入口，由网关加载。

## 凭据要求

上游注册信息与公开说明均标注为无需 API Key 的公开 MCP 端点，因此配置中没有认证头，也不需要配置密钥。若上游未来要求认证，代码会把包含认证、401、403、凭据或 token 的工具错误映射为 `OBJECT_AUTH_REQUIRED`，但当前配置不提供凭据。

## 未实测情况

- 未在真实网关中连接 `https://www.pops4.com/boards/mcp`，未实际调用 `get_company_performance`。
- 上游工具的确切入参名、`structuredContent`/文本响应的真实结构、错误文本和候选列表字段未在材料中给出。实现按 `{ q }` 调用，优先读取 `structuredContent`，否则解析文本 JSON；若结构与假设不符，适配器会报 `OBJECT_INVALID_RESPONSE`，需要按真实响应调整。
- 搜索结果的候选识别依赖 `candidates` 数组或顶层数组，以及候选中的 `ticker`、`symbol`、`name`、`company` 字段；这些字段名尚未实测。找不到候选字段时会把整个响应压成一条公司结果，引用回原查询词。
- 未验证限流、超时、分页和网关取消信号的具体传递方式。
