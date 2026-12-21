# FilingFeed SEC EDGAR、XBRL 与美国联邦法规适配器

适配器 ID：`filingfeed-sec-edgar-xbrl-us-regulat-1147ec85`

## 上游

- 名称：FilingFeed — SEC EDGAR, XBRL & US Regulations API
- 仓库：https://github.com/digitalfuture/filingfeed-x402
- 远端 MCP（Streamable HTTP）：https://filingfeed.pulauberapi.workers.dev/mcp
- 文档中公开的三个 MCP 工具：
  - `sec_filings`：按 ticker 或 CIK 获取 SEC EDGAR 披露，支持表单过滤与 `limit`（1–50）。
  - `sec_financials`：按 ticker 或 CIK 获取标准化 US-GAAP XBRL 财务时间序列，支持 `periods`（1–16）。
  - `us_regulations`：按查询词检索美国联邦公报文件，支持类型过滤与 `limit`（1–25）。

## 对象与地址

地址均由适配器 ID、对象类型和参数组成，可直接冷启动解析。

- `filing`：`filingfeed-sec-edgar-xbrl-us-regulat-1147ec85@filing=ticker=AAPL&accession=0000320193-24-000123`
  - 也可用 `cik=<cik>` 代替 `ticker`。
  - 解析时调用 `sec_filings`，最多读取最近 50 条披露，再按 `accessionNumber` 精确匹配。超过最近 50 条的记录无法定位。
- `financials`：`filingfeed-sec-edgar-xbrl-us-regulat-1147ec85@financials=ticker=AAPL`
  - 也可用 `cik=<cik>`，并可附加 `periods=<1-16>`。
  - 解析时调用 `sec_financials`，返回该公司全部已归一化指标。
- `regulation`：`filingfeed-sec-edgar-xbrl-us-regulat-1147ec85@regulation=q=stablecoin&document=2026-12345`
  - 解析时用 `q` 调用 `us_regulations`（`limit=25`），再按 `documentNumber` 精确匹配。
  - 该引用依赖查询词；若目标文件不在该查询前 25 条结果中，会返回 `OBJECT_NOT_FOUND`。

## 搜索

提供搜索能力 `gateway.search:filingfeed-sec-edgar-xbrl-us-regulat-1147ec85`，底层调用 `us_regulations`。搜索结果引用包含查询词和 `documentNumber`，可再交给 `resolve` 读取。召回数上限为 25。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入适配器目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 合并到网关的 `search.sources`，将 `extensions` 合并到网关的 `extensions`。
3. 三个原生工具各绑定一个 MCP 实例，均指向远端 Streamable HTTP 地址；未配置自定义请求头。

## 凭据与付款要求

- 文档声明无需 API Key，但 `sec_filings`、`sec_financials`、`us_regulations` 均为 x402 付费工具，需要按次以 Base Mainnet USDC 付款。
- 文档中的免费入口是 HTTP `POST /demo/filings`，不是已文档化的 MCP 工具，因此本适配器未接入该免费入口。
- 网关配置未包含 x402 付款签名。若网关或调用环境不能完成 x402 v2 付款，工具错误会被映射为 `OBJECT_AUTH_REQUIRED`。
- 上游若返回 HTTP 402 或错误文本含 `payment`、`x402`、`402`，适配器按需要付款处理；其他上游错误按普通读取失败抛出。

## 未实测说明

本交付未实际调用上游 MCP，原因包括缺少可用的 x402 付款签名，且材料未包含 `src/mcp/handler.ts` 的完整实现。工具名、输入字段与输出结构依据仓库 README、`src/types.ts` 和 `src/index.ts` 中付费路由的公开定义整理；若 MCP 实际包装结构与 REST 输出不同，需要在真实环境中验证并调整响应解析。示例中的 accession number 与 document number 用于展示可解析格式，不代表已验证存在的记录。
