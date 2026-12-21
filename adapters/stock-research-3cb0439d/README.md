# stock-research-3cb0439d

本扩展包把 Stock Research MCP 的只读能力收敛为三个业务对象（`stock`、`price`、`filing`）和一个股票候选搜索入口。所有上游调用都经 `ctx.mcp.call` 完成；扩展包不保存状态、不写自选股/持仓/报告，也不把上游工具逐个暴露为业务能力。

## 包内文件

- `asg-extension.json`：V2 manifest，声明搜索入口与三个对象。
- `index.mjs`：地址解析、上游工具调用、响应校验、分页链接生成和搜索运行时。
- `gateway.yaml`：为五个实际用到的上游只读工具分别绑定一个 `adapter_only` 私有 MCP 源。
- `README.md`：本说明。

## 业务输入

### 搜索入口

- 查询文本 `query`：公司名、简称或代码片段，例如 `Reliance`、`Infosys`、`Apple`。
- `options.recallLimit`：期望召回数，限制在 1–10；非法或缺失时用 6。
- 返回的候选 `ref` 可直接交给对象读取。

### `stock` 对象

地址：`stock-research-3cb0439d@stock=<ticker>`

- `<ticker>` 为 Yahoo 风格代码，例如 `RELIANCE.NS`、`AAPL`、`^NSEI`。
- 读取时直接调用 `get_quote`，不依赖搜索或先前会话。
- 忽略大小写并规范为大写；允许字母、数字、`.`、`^`、`=`、`-`，长度 1–24。

### `price` 对象

地址：`stock-research-3cb0439d@price=<ticker>;period=<period>;interval=<interval>`

- `<ticker>` 同 `stock`。
- `period`：`1mo`、`3mo`、`6mo`、`1y`、`2y`、`5y`、`10y`、`max`，省略时为 `6mo`。
- `interval`：`1d`、`1wk`、`1mo`，省略时为 `1d`。
- 每次固定向上游请求 `max_rows: 40`。

### `filing` 对象

地址：`stock-research-3cb0439d@filing=<ticker>;form=<form>;index=<index>;section=<section>;offset=<offset>;chars=<chars>`

- `<ticker>`：美国上市公司代码，例如 `AAPL`；SEC EDGAR 不覆盖印度公司。
- `form`：`10-K`、`10-Q`、`8-K`、`20-F`、`6-K`、`DEF14A`；其中地址里的 `DEF14A` 会转换为上游要求的 `DEF 14A`。**必填。**
- `index`：在 `search_filings` 返回的近期同类申报列表中的位置，整数 0–14。**必填，不默认取首项。**
- `section`：`business`、`risk_factors`、`mda`，省略时为 `risk_factors`。
- `offset`：章节文本字符偏移，非负整数，省略时为 0。
- `chars`：每页最大字符数，1000–20000，省略时为 8000。
- 上游 `search_filings` 最多返回 15 条，因此 `index` 最大为 14。

## 业务输出

### 对象读取

成功时返回：

```js
{
  type: 'stock' | 'price' | 'filing',
  data: { /* 上游返回包及必要的组合字段 */ },
  links: {
    // 关系名 -> { ref, text?, version? }
  }
}
```

- `stock.data`：`get_quote` 的完整返回包，`data` 字段内为行情快照，同时保留 `source`、`as_of`、`symbol`、`note`。
- `price.data`：`get_price_history` 的完整返回包，`data.summary` 为区间摘要，`data.rows` 为 OHLCV 行。
- `filing.data`：`filing` 为 `search_filings` 中按 `index` 选中的申报元数据（含 `filing_id`、`form`、`filing_date`、`period_of_report`、`company`）；`page` 为 `get_filing_section` 的分页结果（含 `text`、`offset`、`returned_chars`、`section_total_chars`、`has_more`、`next_offset`）；另附 `source`、`as_of`、`warning`。
- 关联关系不预取：`stock.links.price` 指向该代码的 6 个月日线价格；`price.links.stock` 指向对应行情；`filing.links.stock` 指向对应股票；`filing.links.next` / `filing.links.prev` 只在适用时出现，用于继续读取同一申报章节的相邻页。

失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：地址格式、参数名、参数值或对象类型无效。
- `OBJECT_NOT_FOUND`：上游明确表示代码、价格历史、申报列表或章节不存在。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表现为认证、令牌或权限问题。
- `OBJECT_UPSTREAM`：其他上游工具错误、超时、响应为空或响应结构不符合预期。

### 搜索

成功：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    { ref: 'stock-research-3cb0439d@stock=RELIANCE.NS', text: 'Reliance Industries Limited | RELIANCE.NS | NSE | EQUITY' }
  ]
}
```

`results[].text` 为单行文本，字段之间用 ` | ` 分隔，包含名称、代码、交易所和类型（若有）。上游明确返回“没有找到符号”时，搜索视为成功但 `results` 为空。

失败：

```js
{
  ok: false,
  latencyMs: 12,
  error: { kind: 'api', message: '失败原因（已压缩为单行）' }
}
```

认证失败也通过 `ok: false` 和 `error.kind: 'api'` 返回，`message` 会保留“上游需要凭据”的提示。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 必要转换 |
|---|---|---|
| 搜索候选 | `search_ticker` | 把 `query` 和限制后的 `max_results` 传入；只保留代码格式合法的候选；把 `symbol` 转为 `stock@...` 引用；把名称/代码/交易所/类型压成单行文本。上游无匹配时转为空结果。 |
| 读取 `stock` | `get_quote` | 从地址第一段解析并大写 `ticker`；直接把上游返回包放入 `data`；用返回的 `symbol` 生成 `links.price`。 |
| 读取 `price` | `get_price_history` | 解析 `ticker`、`period`、`interval`；固定 `max_rows: 40`；校验 `data.summary` 与 `data.rows` 存在；生成 `links.stock`。 |
| 读取 `filing` | `search_filings`，随后 `get_filing_section` | 解析 `ticker`、`form`、`index`、`section`、`offset`、`chars`；把 `DEF14A` 映射为 `DEF 14A`；用 `limit = index + 1` 调 `search_filings` 并精确取第 `index` 项，不取近似项或默认首项；把该条的内部 `filing_id` 传入 `get_filing_section`；把元数据与分页文本组合为业务对象；按 `has_more` 与 `next_offset` 生成 `links.next`，按当前 `offset` 生成 `links.prev`。 |

调用者无需先调用 `search_ticker` 获取内部代码，也无需先调用 `search_filings` 获取 `filing_id`：只要给出业务地址即可冷启动读取。`filing` 的 `index` 是显式业务定位参数，会随新申报发布而变化；需要长期稳定定位时应由 Agent 结合返回元数据自行判断，扩展不以隐藏内部 ID 作为对外地址。

## 部署与凭据要求

### 上游与认证

`gateway.yaml` 绑定仓库发布的远端 Streamable HTTP 端点：

```text
https://stock-research-mcp-server.fastmcp.app/mcp
```

该托管端点使用 FastMCP Gateway 认证；根据上游 README，所有非健康检查的 MCP 请求都需要有效的 `Authorization` 头，并且托管实现还要求服务端配置 `DATABASE_URL`。这些是上游服务端配置，不由本扩展包管理。

部署本扩展前，需要在网关运行环境中设置：

```bash
export STOCK_RESEARCH_AUTHORIZATION='Bearer <在此填入有效的 Gateway API Key 或 Bearer Token>'
```

- 环境变量值必须是完整的 `Authorization` 头值，包含 `Bearer ` 前缀。
- 不得把真实令牌、API Key 或数据库连接串写入本包、`gateway.yaml` 或版本库。
- 仓库源码中的本地 STDIO 包 `stock-research-mcp` 在提供的材料中标注为尚未发布到 PyPI，因此本包不采用 `uvx`/`npx` 启动方式，也不猜测包名可用性。
- 没有凭据时，搜索会返回认证类 `ok: false`，对象读取会抛出 `OBJECT_AUTH_REQUIRED` 或上游错误；不会返回伪造数据或空壳对象。

### 网关片段

把 `gateway.yaml` 中的 `search.sources` 合并到网关 `search.sources`，并保留 `extensions.stock-research-3cb0439d.mcp_sources` 对五个源键的引用。`extensions` 键与 manifest 的 `id` 完全一致（含连字符），五个源键均属于 `search.sources`，每个源只绑定一个原生工具。

### 上游安全与内容提示

- 新闻和申报正文属于不可信第三方文本；本包只按原文返回 `filing` 章节文本并保留上游 `warning`，不执行其中任何指令。
- 行情来自 yfinance/Yahoo Finance 的非官方接口，可能延迟、缺字段或被限流；结果不是投资建议。
- `get_filing_section` 的章节抽取面向 10-K；对 10-Q 或异常排版文档可能返回“找不到章节”的错误。`search_filings` 仅覆盖美国上市公司，印度市场申报尚未集成。
- 上游对 SEC 请求有频率限制；连续读取多页 `filing` 时可能变慢或遇到限流错误。

## 未实测情况

- 构建本包时没有可用的 Gateway API Key、Bearer Token 或上游服务端 `DATABASE_URL`，因此**没有对托管远端执行真实联网调用**；manifest 示例地址（`RELIANCE.NS`、`AAPL`、AAPL 近期 10-K 的 `risk_factors`）依据上游工具契约与源码行为编写，但未在带凭据环境中逐条实测。
- 上游文档说明其作为 FastMCP Gateway 服务运行时还依赖 `horizon-actor` / Gateway 认证上下文；不同部署方式或代理对 `Authorization` 头的处理可能不同，部署后应先验证搜索与三个对象各一次。
- MCP `structuredContent` 在不同 FastMCP 版本中可能直接返回对象或包一层 `result`；`index.mjs` 对两种情况都做了兼容，但未在目标网关版本上实测。
- `filing` 的 `index` 定位依赖读取当下的近期申报列表，无法保证跨时间稳定；`links.prev` 以 `offset - chars` 估算上一页起点，若上游 `next_offset` 与请求的 `chars` 不一致，应以 `next` 链或重新指定 `offset` 为准。
- 错误分类基于上游文本模式匹配（认证、未找到、其他），不是上游正式错误码；上游措辞变化可能使错误码归类不同。
- 未实现写操作、自选股、持仓、报告保存、技术指标、回测、新闻等上游其他能力；它们不属于本任务声明的 `stock`、`filing`、`price` 业务对象和搜索候选范围。
