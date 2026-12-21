# sec-edgar-financials-insider-trading-0c9cf507

SEC EDGAR 申报表适配器。平台来源标识为 `io.github.1170610033/sec-edgar-financials-mcp`，本扩展身份严格使用任务给定的 `sec-edgar-financials-insider-trading-0c9cf507`。

## 业务输入

- 对象读取地址：`sec-edgar-financials-insider-trading-0c9cf507@form=<ticker>/<accession>`。
- `ticker`：美股股票代码，例如 `NVDA`，读取时统一转为大写。
- `accession`：SEC 申报编号，完整格式为 `0001045810-25-000023` 这类带连字符的 18 位编号。
- 搜索输入：一个非空关键词查询，例如 `sovereign AI`；`options.recallLimit` 控制候选数量，限制在 1 至 50，缺省为 10。

调用者不需要先调用上游其他工具获取内部 ID。已知股票代码和申报编号即可直接读取指定申报表。

## 业务输出

- `resolve` 成功返回 `{ type: "form", data }`。`data` 保留上游申报记录的原始字段，并补充统一的 `ticker`、`accession`、`formType`、`filingDate`、`companyName`、`secUrl`、`indexUrl` 字段；上游未提供的字段为空字符串。
- 搜索结果返回 `{ ok: true, latencyMs, results }`，其中每项为 `{ ref, text }`。`ref` 是指向 `form` 类型的可解析地址，`text` 是单行标题与摘要信息。
- 搜索结果缺少股票代码或有效申报编号时不会生成引用，以免产生不可解析地址。
- 读取失败可能返回 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AMBIGUOUS` 或 `OBJECT_AUTH_REQUIRED`。
- 搜索失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具及中间转换

远端 MCP 地址为 `https://sec-edgar-financials-api.chenjunchen57.workers.dev/mcp`，所需请求头为 `x-api-key`。所有读取只通过 `ctx.mcp.call` 完成。

- 申报读取：调用 `get_filings`，参数为 `{ ticker, limit: 100 }`。从返回值中的 `filings`、`forms`、`results`、`items` 或 `data` 列表提取记录，将申报编号规范化为带连字符格式并与地址中的编号精确比较。只有唯一匹配时才返回 `form` 对象。
- 全文搜索：调用 `search_filings`，参数为 `{ query, limit }`。从结果列表提取记录，兼容顶层字段、`_source` 嵌套字段、`tickers` 数组以及 `display_names` 中的股票代码，再生成 `form=<ticker>/<accession>` 候选引用。
- 中间转换只包括字段别名归一化、申报编号格式归一化、股票代码大写化和候选引用拼装，不在适配器内做跨对象组合、筛选、分析或导出。

## 部署与凭据要求

1. 在网关中加载 `gateway.yaml`，并确保扩展键与 manifest 的 `id` 完全一致。
2. 部署环境需要提供环境变量 `RAPIDAPI_KEY`，值为 RapidAPI 平台签发的应用密钥；`gateway.yaml` 仅使用 `env:RAPIDAPI_KEY` 占位，不包含实际凭据。
3. 依据上游说明，需要在 RapidAPI 订阅对应 API 套餐后才能使用密钥。未订阅、密钥错误、配额耗尽或权限不足时，读取会失败并可能返回 `OBJECT_AUTH_REQUIRED`。
4. 上游远端为 HTTP MCP，无需本地 npm 包或 stdio 命令。

## 未实测情况

- 当前材料只包含仓库说明、MCP 注册描述和远端地址，没有提供实际 MCP 工具清单、工具输入 Schema 或响应 Schema，也没有可用凭据。
- `get_filings` 与 `search_filings` 是根据仓库 README 中 `/v1/filings` 与 `/v1/search` 能力映射得到的工具名假设；参数名 `ticker`、`query`、`limit` 以及响应列表字段同样未经真实调用验证。若线上工具名或参数不同，需要同步修改 `gateway.yaml` 与 `index.mjs` 顶部常量及调用参数。
- 对象读取固定请求最多 100 条最近申报，不实现翻页。若目标申报不在上游该次返回范围内，会返回 `OBJECT_NOT_FOUND`；上游实际每页上限若低于 100，可能直接报错。
- 搜索结果的股票代码或申报编号字段若与兼容规则不匹配，该结果会被跳过，因此候选数量可能少于上游原始结果数。
- 所有示例地址仅表示真实可用的地址格式，未在本次交付中通过线上读取验证。
