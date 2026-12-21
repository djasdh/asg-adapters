# Agent Rynku GPW 数据适配器

适配器 ID：`agent-rynku-warsaw-stock-exchange-gp-9414e8ab`

本扩展将 Agent Rynku 的公开 GPW（华沙证券交易所）MCP 数据映射为四个业务对象和一个公司搜索能力。它只调用上游公开只读工具，不复制上游工具清单，也不访问需要账户的写接口。

## 业务能力

### 1. 搜索：公司候选

搜索运行时导出为 `engine`，身份为：

- `group: "gateway.search"`
- `name: "agent-rynku-warsaw-stock-exchange-gp-9414e8ab"`
- `id: "gateway.search:agent-rynku-warsaw-stock-exchange-gp-9414e8ab"`

输入是查询词，支持公司名称、股票代码、别名或 ISIN。`options.recallLimit` 会被限制在 1 至 20。输出每个候选一行，包含：

- `ref`：可直接读取的公司对象引用，例如 `agent-rynku-warsaw-stock-exchange-gp-9414e8ab@company=KGHM`
- `text`：单行文本，包含规范代码、公司名称、ISIN 和公司页面地址（上游返回时）

搜索不把第一项当作指定对象；调用者仍需根据候选选择公司的 `ref`。

### 2. `company`：公司标识

地址格式：

```text
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@company=KGHM
```

`company=<SYMBOL|ISIN>` 返回指定公司的标识记录。输出保留上游搜索结果中的公司对象，并附带：

- `links.stock`：该公司季度财务 KPI 的引用
- `links.price`：该公司日线价格的引用

上游没有按规范代码直接读取公司卡片的公开工具，因此实现会先调用 `search_gpw_companies`，再用规范股票代码或 ISIN 做精确匹配。没有精确匹配或匹配到多个规范代码时返回 `OBJECT_NOT_FOUND`，不会取近似结果的第一项。

### 3. `stock`：季度财务 KPI

地址格式：

```text
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@stock=KGHM
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@stock=KGHM?quartersBack=4
```

- 业务输入：股票代码或 ISIN；可选 `quartersBack`，范围 1 至 20，默认 8。
- 上游工具：`get_quarterly_kpis`。
- 必要转换：查询参数转换为上游的 `quartersBack`；读取结果保留上游字段，并确保顶层有规范化的 `symbol`。
- 输出：上游季度 KPI 响应，包括期间、币种、单位、数据质量、`withheld`、来源和缺失说明等原始字段。上游返回 `unknown_or_ambiguous_instrument` 时抛出 `OBJECT_NOT_FOUND`。

金额字段以上游说明为准：`...PLN` 后缀的金额通常以百万报告币种为单位，`epsPLN` 和 `adjustedEpsPLN` 为每股金额；实际币种必须读取行的 `currency` 字段。缺失值不是零。适配器不计算 TTM、增长率或跨公司排名。

### 4. `earnings`：已知报告日历

地址格式：

```text
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@earnings=market?days=30&limit=100
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@earnings=KGHM?days=30&limit=20
```

- 业务输入：`market` 或公司股票代码；可选 `days`（未来 1 至 90 天，默认 90）和 `limit`（1 至 100，默认 50）。
- 上游工具：`get_public_earnings_calendar`。
- 必要转换：`days` 映射为 `daysAhead`；非 `market` 目标转换为 `symbols: [SYMBOL]`，这是上游 README 明确说明的公开可选筛选参数。响应保留原始日历字段，并增加顶层 `target`。
- 输出：已知报告事件、来源、抓取时间、公司地址及截断信息。空日历是合法结果，不代表没有公司会报告。

### 5. `price`：日线价格历史

地址格式：

```text
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@price=KGHM?days=7&limit=3
agent-rynku-warsaw-stock-exchange-gp-9414e8ab@price=KGHM?days=365&limit=500
```

- 业务输入：股票代码或 ISIN；可选 `days`（1 至 3650，默认 365）和 `limit`（1 至 500，默认 250）。
- 上游工具：`get_public_price_history`。
- 必要转换：查询参数直接映射为上游 `days`、`limit`；保留上游响应字段，并确保顶层有规范化的 `symbol`。
- 输出：日线 OHLCV、实际首末日期、价格尺度、调整元数据、来源、币种、截断信息和缺失原因。上游返回 `unknown_or_ambiguous_instrument` 或 `unsupported_market` 时抛出 `OBJECT_NOT_FOUND`。

该对象只覆盖上游声明的 GPW 股票日线历史，不包含指数、ETF、债券、实时行情或供应商按需抓取。公共日线是存储历史，不是实时报价；调整后的历史可能因拆股或分红变化。

## 引用与链接

对象引用由网关按首个 `@` 分发，适配器解析 `company=...`、`stock=...`、`earnings=...`、`price=...` 部分。所有链接都使用同一适配器命名空间和可用地址格式，不生成 `web:`、`file:` 或不可解析引用。

- 公司对象提供 `stock`、`price` 链接。
- 股票对象提供 `company`、`price` 链接。
- 价格对象提供 `company`、`stock` 链接。
- 日历对象不预取关联公司或其他对象。

适配器不把上游全部工具逐一暴露。公开的 `get_financial_ratios`、`get_public_dividends` 以及所有需要 API 密钥的账户工具都不在当前四个业务对象中，因此未绑定。跨对象筛选、组合、收益率或回撤计算由 Agent 在 Python 中完成。

## 上游工具绑定

`gateway.yaml` 通过远端 Streamable HTTP 连接：

- 地址：`https://agentrynku.pl/api/mcp`
- 传输：`http`
- 每个原生工具单独绑定为 `adapter_only` 来源
- 扩展键严格等于适配器 ID

使用的上游工具：

| 私有来源键 | 上游工具 | 用途 |
|---|---|---|
| `agentrynku_gpw_search_companies` | `search_gpw_companies` | 搜索候选与精确读取 `company` |
| `agentrynku_gpw_quarterly_kpis` | `get_quarterly_kpis` | 读取 `stock` |
| `agentrynku_gpw_earnings_calendar` | `get_public_earnings_calendar` | 读取 `earnings` |
| `agentrynku_gpw_price_history` | `get_public_price_history` | 读取 `price` |

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 作为 V2 扩展包部署到 ASG 网关。
2. 网关需要能够访问 `https://agentrynku.pl/api/mcp`。
3. 本适配器的公开数据无需 API 密钥、OAuth 或额外环境变量；`gateway.yaml` 不配置 `Authorization` 头。
4. 上游说明中可选的 `AGENTRYNKU_API_KEY` 仅用于额外账户工具，本适配器不依赖它，也不应在配置中写入真实密钥。
5. 若部署环境需要出站代理或额外网络策略，由运行网关的环境负责配置，不在扩展代码中处理。

## 错误处理

- 地址或参数不合法：抛出带 `OBJECT_INVALID_REF` 的错误。
- 精确公司匹配失败、季度 KPI 标的未知、公共价格标的不受支持：抛出带 `OBJECT_NOT_FOUND` 的错误。
- 上游明确返回认证需求时：抛出带 `OBJECT_AUTH_REQUIRED` 的错误。
- 上游工具错误、缺少响应内容或非 JSON 文本：抛出带 `OBJECT_UPSTREAM_ERROR` 的错误。
- 搜索运行时捕获错误并返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 边界与未实测说明

- 本实现依据提供的仓库 README、`TOOLS.md`、`site/data/tools.json` 和任务材料编写，未联网调用上游进行端到端实测，也未在目标 ASG 网关中加载验证。
- 公司对象依赖 `search_gpw_companies` 返回结果中的规范代码、ISIN 等字段；代码对常见结果容器和字段名做了容错，但真实响应结构仍需联调确认。
- `earnings=<SYMBOL>` 使用上游 README 明确列出的可选 `symbols` 参数；提供的 `tools.json` 输入 Schema 快照没有列出该字段，若实际部署的上游版本拒绝该参数，应仅使用 `earnings=market`，或根据线上工具 Schema 更新适配器。
- 上游公开调用有每日额度、速率限制和响应大小限制；HTTP 429 时应遵守 `Retry-After`。本适配器不重试、不缓存、不绕过额度。
- 上游数据可能不完整或显式缺失；空日历、缺失财务字段、未知价格尺度和 `truncated: true` 都必须按上游语义向用户说明，不能解释为零值、无事件或完整覆盖。
- 本适配器不构成投资建议，不连接券商，也不执行任何交易或写操作。
