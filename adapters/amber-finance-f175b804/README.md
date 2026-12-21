# Amber Finance 单源适配器（amber-finance-f175b804）

## 身份与边界

- 适配器 ID：`amber-finance-f175b804`，扩展键、manifest ID 均使用该 ID。
- 上游平台身份：`com.amberstocks/amber-finance`，展示名 `Amber Finance`。
- 搜索运行时身份：`gateway.search:amber-finance`，`engine.name` 与冒号后的名称一致。
- 只通过 `ctx.mcp.call` 只读访问上游 MCP；不直接请求 REST 地址，不写文件，不依赖之前的搜索、会话或对话。

## 业务输入

对象地址在 gateway 前缀之后传给 `resolve`，完整引用示例带适配器前缀：

1. `amber-finance-f175b804@company=NVDA`
   - 读取单只公司。`<TICKER>` 为 1–10 位大写字母、数字、点或连字符，适配器会转大写。
   - 示例：`NVDA`、`AAPL`。

2. `amber-finance-f175b804@filing=market`
   - 读取全市场近期 SEC 10-K/10-Q 文件正文差异页。
   - 也支持 `amber-finance-f175b804@filing=NVDA` 读取指定公司的近期文件差异页。

3. `amber-finance-f175b804@stock=NVDA,AAPL`
   - 读取 2–5 只不同股票的并排比较记录，逗号分隔，最多 5 只。
   - 不提供单只股票直接读取，因为上游 `amber_compare_companies` 至少需要两只股票；不伪造单股接口。

搜索只接受明确前缀，避免把公司名、行业名和股票代码混淆：

- `ticker:<TICKER>`：按股票代码验证并返回一个公司候选，例如 `ticker:NVDA`。
- `lens:<LENS>`：按上游枚举的筛选镜头返回公司候选，支持 `cash-machines`、`buyback-cannibals`、`underpriced`、`rule-of-40`、`hidden-dilution`、`insider-buys`、`material-events`。
- `sector:<SECTOR>`：按行业名称或 slug 返回筛选后的公司候选，例如 `sector:semiconductors`。

## 业务输出

- `company`：返回 `{ ticker, format: "markdown", markdown }`。上游 `amber_get_company` 只返回 Markdown 文本，本适配器不猜测其内部标题格式，原样保留，由 Agent 在 Python 中解析。`links.filings` 指向对应公司的文件差异页。
- `filing`：返回 `{ scope, ticker, count, filings, feed_url }`。`filings` 是上游 `filing_diffs` 数组，单项文件没有独立可读地址，因此内嵌在该对象中。上游不支持按文件 ID 直读，也没有 offset 翻页；固定读取最近 20 条。指定 ticker 且结果为空时会额外调用公司工具确认 ticker 是否存在，避免把未知代码误当作空列表。`links.company` 指向公司对象。
- `stock`：返回 `{ tickers, compare_url, companies }`，其中 `companies` 为上游比较结果，包含各公司的市值、True FCF 利润率、SBC/营收、4 年稀释和隐含 10 年收入增长等字段。
- 搜索：返回 `{ ok, latencyMs, results }`；每个候选项为单行 `{ ref, text }`，`ref` 为完整 `amber-finance-f175b804@...` 地址。失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与中间转换

只绑定实际用到的上游工具，不逐个暴露全部 MCP 工具：

- `amber_get_company`：用于 `company=<ticker>` 读取和 `ticker:` 搜索。读取失败映射为 `OBJECT_NOT_FOUND`；成功但无文本内容映射为 `UPSTREAM_BAD_RESPONSE`。
- `amber_get_recent_signals`：用于 `filing=market` 和 `filing=<ticker>`，传 `type: "diffs"`、`limit: 20`，仅取 `filing_diffs`，不使用同响应中的 `insider_buys`。空结果时对指定 ticker 追加一次公司存在性校验。
- `amber_compare_companies`：用于 `stock=`，解析并校验 2–5 个不同 ticker；上游报告覆盖不可用时映射为 `OBJECT_NOT_FOUND`。
- `amber_screen_companies`：用于 `lens:`、`sector:` 搜索，应用 `recallLimit`（限制在 1–50）并把返回公司映射为 `company=` 候选。

未绑定 `amber_get_lenses`、`amber_get_sector_benchmarks`，避免把非自由文本的展示型工具照搬成能力。上游错误不会伪装成空对象；除搜索候选无匹配外，读取失败均抛出错误。

## 部署与凭据

- 部署方式：使用同包的 `asg-extension.json`、`index.mjs`、`gateway.yaml`。上游为远端 Streamable HTTP MCP：`https://amberstocks.com/api/mcp`。
- `gateway.yaml` 中每个原生工具单独绑定一个 `adapter_only` 源，并全部列入 `extensions.amber-finance-f175b804.mcp_sources`。
- 上游为公开只读、无登录要求，不需要 API Key 或 Cookie；`gateway.yaml` 未配置 `headers`，也没有需要填写的密钥占位。
- 上游可能按客户端施加公开限流；遇到限流或网络错误时适配器返回 API 错误，由调用方重试。

## 未实测与限制

- 本包未在真实网关中联网实测，也没有实际凭据或运行日志；实现依据是提供的 MCP 工具 Schema、路由源码和 OpenAPI 片段。
- `company=NVDA`、`company=AAPL`、`filing=market`、`filing=NVDA`、`stock=NVDA,AAPL` 为文档与源码可支持的示例地址，但未在本环境实际请求验证。
- 公司对象返回原始 Markdown，未做字段级抽取；文件对象只返回最近 20 条且无分页；股票对象是 2–5 只比较组合而非单股快照。上游数据覆盖、字段命名或限流策略变化可能导致请求失败。
