# EasyQuant Research 单源适配器（easyquant-research-6e83cf80）

## 一、适配的业务能力

本适配器只提供两个业务对象类型和一项搜索能力：

- `stock`：EasyQuant 条件选股结果中的一条 A 股记录。
- `etf`：EasyQuant 条件选股结果中的一条场内 ETF 记录。
- 搜索：把用户给出的 EasyQuant 条件表达式交给上游筛选，返回命中的候选记录及其可解析引用。

不把上游的 `catalog`、`backtest_portfolio`、`backtest_timing`、`factor_report`、`robustness`、AlphaSpec 草稿评估等工具逐一暴露为业务能力；这些能力要么是研究计算，要么是内部参考信息，不是本适配器声明的 `stock`、`etf` 对象读取或候选搜索。

## 二、业务输入

### 1. 搜索输入

搜索运行时接收一个字符串 `query`，其内容必须是 EasyQuant 条件表达式：

- 默认按 A 股 `market=cn_stock` 搜索，例如：
  - `(pe_ttm > 0) * (pe_ttm < 15) * (dv_ttm > 3)`
- 以 `etf:` 前缀按场内 ETF `market=cn_etf` 搜索，例如：
  - `etf: MA(amount, 20) > 1e8`
- 以 `stock:` 前缀显式指定 A 股。
- `options.recallLimit` 控制最多返回多少条候选，内部默认 10，最多 1000；未提供时使用默认值。
- 上游 `screen` 的 `limit` 由本适配器按召回数与最小 10 条自动生成，并限制在 1 到 1000 之间。

搜索不猜测自然语言含义，也不把股票名称、简称或自由文本自动翻译为表达式。上游文档只证明 `screen` 接受条件表达式，因此表达式是唯一有证据支持的搜索输入。字段名、单位和函数写法以上游 `catalog` 文档及公开参考为准，本适配器不臆造字段。

### 2. 对象引用输入

对象地址格式：

```text
easyquant-research-6e83cf80@stock=<url-encoded-params>
easyquant-research-6e83cf80@etf=<url-encoded-params>
```

`params` 是 URL 查询串，支持以下参数：

| 参数 | 是否必需 | 说明 |
| --- | --- | --- |
| `code` | 必需 | 标的代码，例如 `600519.SH`、`510300.SH` |
| `market` | 必需且须匹配类型 | `stock` 只能为 `cn_stock`，`etf` 只能为 `cn_etf` |
| `condition` | 必需 | 传入上游 `screen` 的条件表达式 |
| `date` | 可选 | `YYYY-MM-DD`，不传时由上游使用最近交易日 |
| `rank_by` | 可选 | 排序表达式 |
| `rank_order` | 可选 | `desc` 或 `asc` |
| `top_n` | 可选 | 1 到 1000 的整数，传入上游 `screen` |
| `limit` | 可选 | 1 到 1000 的整数，传入上游 `screen` |

搜索返回的每个 `ref` 都完整携带上述参数和命中的 `code`，因此无需先调用搜索、无需会话状态，也可以直接冷启动 `resolve`。引用中同一个标的可能因条件、日期或排序不同而成为不同的筛选记录地址；这是为了让对象读取能够在不依赖上游内部 ID 的前提下，严格重现产生该记录的同一次筛选。

## 三、业务输出

### 1. 搜索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 1234,
  "results": [
    {
      "ref": "easyquant-research-6e83cf80@stock=...",
      "text": "上游返回的该条记录的单行 JSON 摘要"
    }
  ]
}
```

- `text` 是上游返回记录的单行摘要，避免换行被网关拆成多个候选。
- 搜索只返回候选，不自动读取候选详情，也不自动发起回测或因子分析。
- 没有命中时返回 `ok: true` 且 `results: []`。
- 上游错误、鉴权失败、任务失败或输入不合法时返回：

```json
{
  "ok": false,
  "latencyMs": 1234,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

### 2. 对象读取输出

`resolve` 成功时返回：

```json
{
  "type": "stock",
  "data": {
    "market": "cn_stock",
    "code": "600519.SH",
    "...": "上游 screen 返回的该条记录字段"
  }
}
```

或 `type: "etf"`。`data` 保留上游记录字段，并显式补充 `market` 和规范化后的 `code`。

失败时抛出带错误码的错误：

- `OBJECT_INVALID_REF`：地址格式、参数集合、类型与市场匹配、数字范围或日期格式不合法。
- `OBJECT_NOT_FOUND`：上游筛选结果中没有找到引用所指定的 `code`。
- `OBJECT_AUTH_REQUIRED`：上游提示需要登录、鉴权失败或匿名额度不可用。
- 其他上游错误：抛出普通错误，保留上游错误信息。

## 四、上游工具与中间转换

只调用两个只读上游工具：

| 网关私有源 | 上游工具 | 用途 | 说明 |
| --- | --- | --- | --- |
| `easyquant_screen` | `screen` | 按条件筛选某交易日的股票或 ETF | 匿名体验可用的只读研究工具 |
| `easyquant_job` | `get_job` | 轮询 `screen` 返回的异步任务 | 仅在 `screen` 返回 `RUNNING` 或 `QUEUED` 且带 `job_id` 时使用 |

中间转换全部在 `index.mjs` 中完成：

1. `ctx.mcp.call('easyquant_screen', args)`：将对象引用或搜索输入转成 `screen` 的参数对象。仅传递上游 Schema 声明的字段：`market`、`condition`、`date`、`rank_by`、`rank_order`、`top_n`、`limit`。
2. 如果 `screen` 返回异步状态，按 `retry_after_seconds` 调用 `get_job`，最多轮询 20 次，间隔限制在 0.5 到 5 秒，避免无限等待。
3. `get_job` 返回 `SUCCEEDED` 时取 `result` 文档；`FAILED` 时抛出带原因的错误。
4. 从结果文档中递归查找“元素为带代码字段的对象数组”，取最长的一组作为名单，避免依赖未在证据中披露的顶层输出字段名。
5. 记录代码从 `code`、`symbol`、`ts_code`、`tsCode`、`ticker`、`security_code` 中依次识别。
6. 对象读取在名单中按代码大小写不敏感精确匹配；匹配不到就报 `OBJECT_NOT_FOUND`，不把首项或近似项当成目标。
7. 搜索把同一次 `screen` 调用实际返回的名单记录转换为候选，引用中写回 `code`、`market`、`condition` 以及实际用于筛选的排序、日期和分页上限。

不预取关联对象，不额外读取行情、回测、因子或日志类内容。需要跨对象组合、筛选、统计或导出时，由 Agent 在 Python 中基于返回的候选与对象记录决定。

## 五、部署

`gateway.yaml` 将两个上游工具分别绑定为独立实例，并全部列入 `extensions.easyquant-research-6e83cf80.mcp_sources`：

- `easyquant_screen`：`screen`
- `easyquant_job`：`get_job`

传输方式为远端 HTTP：

```text
https://trade.goeasyquant.com/api/agent/v1/mcp
```

这是上游公开文档给出的托管研究 MCP 端点。部署时把 `gateway.yaml` 合并到网关配置，将 `asg-extension.json`、`index.mjs`、`README.md` 放入扩展包目录并确保入口为 `index.mjs`。

## 六、凭据要求

当前 `gateway.yaml` 不设置 `Authorization` 请求头，因此按上游文档走匿名体验。`screen` 和 `get_job` 都在上游列出的匿名体验工具中，但匿名体验有按 IP 的每日次数限制，额度用完或上游策略变化时可能返回 401 或登录提示。

如果需要使用个人 API Key 提高额度，可在部署时自行给两个源增加：

```yaml
headers:
  Authorization: "env:EASYQUANT_API_KEY"
```

真实密钥只能通过环境变量 `EASYQUANT_API_KEY` 注入，不得写入仓库、扩展包或本 README。代码不读取、不持久化、不上报任何真实凭据。

## 七、未实测情况与边界

- 当前环境没有直接联网实测该远端 MCP，也没有实际运行匿名或带密钥的 `screen` 调用；示例引用按接口证据构造，是否命中取决于上游最新交易日的数据和匿名额度。
- 证据给出了 `screen` 的输入 Schema、工具描述以及“命中总数、名单、每只条件取值”等结果语义，但没有给出完整输出字段名；因此 `index.mjs` 采用代码字段候选键和对象数组递归定位，而不是写死某个未披露的顶层键。
- 如果上游调整输出结构、代码字段名或引入额外的响应包装层，定位逻辑可能需要随新证据调整。
- `screen` 的 `limit`、`top_n` 上限均为 1000，且证据未提供游标或偏移参数，因此本适配器不生成 `next` 翻页链接，也不伪造分页能力。
- 搜索只支持条件表达式，不支持按公司名称、简称或自由文本检索；上游证据中没有可证明的证券名称搜索工具。
- 所有操作均为只读历史研究筛选，不涉及下单、资金账户、策略创建或实盘执行。
