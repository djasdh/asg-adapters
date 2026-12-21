# korea-filings-radar-verified-event-d-d9dbdccc

## 上游与数据

- 上游 MCP：`https://mcp.apify.com/?tools=kr-data-labs/korea-stock-market-filings-scraper-kospi-kosdaq-opendart`
- 底层服务：Apify Actor `kr-data-labs/korea-stock-market-filings-scraper-kospi-kosdaq-opendart`
- 仓库：`https://github.com/classic2424/korea-filings-radar`
- 注册表服务名：`io.github.classic2424/korea-filings-radar`
- 数据来源：韩国 DART 披露中的供货合同、合同解约、可转债重定价、转股和提前赎回事件。
- 上游文档说明按披露计费，约 `$0.15` 每条；实际价格和配额以 Apify 账户为准。一次适配器读取会触发 Actor 运行，可能产生费用。

## 对象与地址

网关去掉适配器前缀后，`resolve` 接收以下地址：

| 对象 | 适配器内地址 | 含义 |
| --- | --- | --- |
| `filing` | `filing=<14位受理编号>` | 披露记录及其核验字段 |
| `event` | `event=<14位受理编号>` | 该披露对应的核验事件 |
| `contract` | `contract=<14位受理编号>` | 仅 `SUPPLY_CONTRACT` 事件的供货合同对象 |

完整引用示例：

- `korea-filings-radar-verified-event-d-d9dbdccc@filing=20260312000123`
- `korea-filings-radar-verified-event-d-d9dbdccc@event=20260312000123`
- `korea-filings-radar-verified-event-d-d9dbdccc@contract=20260312000123`

示例编号仅展示 DART 受理编号格式，不代表已核验存在的具体记录。`links.filing`、`links.event`、`links.contract` 只在对象确有关联时生成，且都指向同一受理编号下可独立解析的对象。

## 部署与凭据

1. 在部署环境设置 `APIFY_TOKEN`，值为 Apify API Token；仓库和配置中不保存实际凭据。
2. 使用随附的 `gateway.yaml` 片段。它通过环境变量占位符 `env:APIFY_TOKEN` 添加 `Authorization: Bearer ...` 请求头。
3. 上游也支持在交互式 MCP 客户端中走 OAuth；当前网关配置采用静态 Token 方式，不实现浏览器 OAuth 流程。
4. 若宿主平台对 Actor 工具名做规范化，需要把 `gateway.yaml` 的 `tool` 与 `index.mjs` 的 `TOOL` 同步改为宿主实际暴露的原生工具名。

## 实现说明

- 仅通过 `ctx.mcp.call` 调用上述单个上游工具，不调用任何写操作接口。
- 每次 `resolve` 都独立执行，不依赖历史搜索、会话状态或先前调用：调用上游 Actor 工具时传入空输入对象 `{}`，然后在本次返回的记录中按 `rcept_no` 精确匹配。
- 响应优先读取 `structuredContent`，并兼容文本中的 JSON、代码围栏 JSON 与逐行 JSON；识别常见的结果数组包装字段后返回原始记录，不修改上游数值。
- 对象只包含上游真实返回的记录字段；`contract` 对非 `SUPPLY_CONTRACT` 记录返回未找到，不伪造空壳合同。
- 未提供 `search` 引擎：当前证据没有给出可用的搜索参数或全量查询协议，无法可靠实现全文/条件搜索。

## 已知限制与未实测情况

- 未在真实 `APIFY_TOKEN` 下执行过端到端调用，因此上游实际工具暴露名、空输入 `{}` 的默认行为、返回包装结构、分页/条数上限和计费均未实测。
- 上游 README 只说明可获取最新披露记录，并称 2020–2026 历史数据仍在准备中；没有看到按任意受理编号单独查询的输入 Schema。适配器不会猜测未公开的查询参数，因此只有出现在本次 Actor 运行结果中的 `rcept_no` 才能解析。无法保证任意历史引用可冷启动命中，这是当前证据下的明确限制。
- 未实现合同解约到原合同、修订披露到原披露的自动关联；上游文档提到存在相关链接，但给出的材料未包含对应字段名，故不猜测字段、不生成不可解析的引用。
- 未实现按股票代码、日期区间或事件类型筛选的搜索能力。
