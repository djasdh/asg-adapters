# ENSEMBLE 单源适配器

适配器身份：`ensemble-74583919`。上游为 ENSEMBLE 的远端 MCP 服务：

- 地址：`https://api.ensemble.markets/mcp`
- 传输：Streamable HTTP
- 仓库：`maddox-southard/ensemble-plugin`

适配器只暴露两个业务动作：一次资产候选搜索，以及按引用读取一个资产或一个宏观/市场数据对象。所有上游调用均为只读。

## 业务输入与输出

### 1. 搜索：`engine.runtime.search(query, options, ctx)`

- 输入：
  - `query`：用户给出的自然语言短语，必填且不能为空。
  - `options.recallLimit`：期望召回数，适配器限制在 1 至 50，缺失或非法时使用 10。
  - `ctx`：网关注入的 MCP 调用上下文。
- 输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`
  - 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`
- `results[].ref` 可直接交给 `resolve`；`text` 为单行候选摘要，包含代码、对象类型和名称。
- 只返回可映射到 `stock`、`etf`、`crypto` 的记录，忽略无法映射或代码格式不可寻址的记录。
- 搜索不是完整筛选器：上游 `list_assets` 的短语查询使用固定关键词规则，可能遗漏条件；完整条件筛选不在本适配器能力范围内。

### 2. 对象读取：`resolve(address, { signal, version }, ctx)`

支持的引用格式：

| 对象类型 | 引用格式 | 示例 | 说明 |
| --- | --- | --- | --- |
| `stock` | `ensemble-74583919@stock=<symbol>` | `ensemble-74583919@stock=AAPL` | 按股票交易代码唯一定位 |
| `etf` | `ensemble-74583919@etf=<symbol>` | `ensemble-74583919@etf=SPY` | 按 ETF 交易代码唯一定位 |
| `crypto` | `ensemble-74583919@crypto=<symbol>` | `ensemble-74583919@crypto=BTC` | 按加密货币交易代码唯一定位 |
| `macro-data` | `ensemble-74583919@macro-data=<canonical-id>` | `ensemble-74583919@macro-data=treasury:par_yield_10y` | 按上游规范数据 ID 定位 |

返回值固定为 `{ type, data }`：

- 资产对象：`data` 为上游 `list_assets` 返回的原始资产记录。
- 宏观数据对象：`data` 为上游 `read_data` 返回的原始摘要。

对象读取不依赖之前的搜索、会话或工具列表；只要有合法且可定位的引用即可冷启动读取。

## 上游工具与中间转换

| 业务动作 | 上游工具 | 传入参数 | 中间转换与验证 |
| --- | --- | --- | --- |
| 资产搜索 | `list_assets` | `{ query, limit }` | 从 `structuredContent` 或文本 JSON 中提取记录；按 `symbol`/`ticker`/`code` 与 `type`/`kind`/`asset_class` 等字段映射对象类型；只生成可解析的完整 `ref` 并去重。 |
| 股票、ETF、加密货币读取 | `list_assets` | `{ query: <symbol>, limit: 25 }` | 以代码精确匹配，且对象类型必须一致；必须恰好匹配一条记录，否则返回 `OBJECT_NOT_FOUND`，不会把首个近似项当作目标。 |
| 宏观/市场数据读取 | `read_data` | `{ ids: [<canonical-id>] }` | 校验规范 ID 字符集后直接读取；保留上游返回结构。 |

适配器未使用 `get_asset`：节选文档没有给出该工具标识参数的确定名称，因此不猜测调用方式。资产对象读取因此是筛选器记录视图，不包含额外元数据、文档段落、价格历史或 Backtest 数据。

## 凭据与部署

1. 在 `gateway.yaml` 中已为两个原生工具分别绑定 `search.sources` 实例：`ensemble_74583919_list_assets` 和 `ensemble_74583919_read_data`，并全部列入 `extensions.ensemble-74583919.mcp_sources`。
2. 上游需要 ENSEMBLE 账户的 OAuth 登录。网关配置通过请求头注入访问令牌，环境变量为 `ENSEMBLE_AUTHORIZATION`。
3. 部署时请将 `ENSEMBLE_AUTHORIZATION` 设置为完整的 HTTP 头值，例如 `Bearer <有效的 OAuth 访问令牌>`。仓库和配置中不包含任何实际凭据。
4. 令牌可能过期；若上游返回认证或登录错误，适配器会将其映射为 `OBJECT_AUTH_REQUIRED`，搜索则返回 `ok: false`。重新完成 ENSEMBLE 登录并更新环境变量后再调用。
5. 若网关自身支持远端 MCP 的 OAuth 流程，应按网关版本配置 OAuth；本配置只表达静态请求头注入方式。

依赖：无额外 npm 依赖；运行环境需支持 ESM，版本为 `0.1.0`。

## 错误码

- `OBJECT_INVALID_REF`：地址格式、资产代码或规范数据 ID 非法。
- `OBJECT_NOT_FOUND`：资产未找到，或精确匹配到多条无法唯一定位的资产。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明需要认证、登录或授权。
- `OBJECT_INVALID_RESPONSE`：上游返回为空、无法解析为 JSON，或缺少必要的调用上下文。

## 限制与未实测情况

- 本适配器没有在真实 ENSEMBLE 账户或真实 MCP 响应上执行联调；代码依据节选文档实现。
- 上游响应字段只通过通用容器与常见别名字段解析，实际生产 Schema 若使用不同字段名，可能需要按真实响应调整。
- `AAPL`、`SPY`、`BTC` 和 `treasury:par_yield_10y` 是配置中的可寻址示例；其中 `BTC` 的资产类型与代码形式、以及 `AAPL`/`SPY` 在 `list_assets` 中的精确记录形态尚未实测。
- 宏观数据搜索未包含在搜索运行时中；调用方需要提供上游文档中的规范数据 ID，例如 `treasury:par_yield_10y`、`nyfed:sofr` 或 `calendar:all`。
- 不提供 Backtest、Optimizer、Backfill、账户、文档全文、价格历史或交易能力。
- 所有示例均可能需要有效的 ENSEMBLE 登录；没有可确认的无凭据公开读取示例。
