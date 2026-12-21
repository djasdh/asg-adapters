# Hyperodds 股票快照适配器

- 适配器 ID：`hyperodds-b3e1842d`
- 上游：Hyperodds MCP（`com.usehyperodds/mcp`，版本 `0.4.0`）
- 上游地址：`https://api.usehyperodds.com/mcp`（Streamable HTTP）
- 源码仓库：`https://github.com/usehyperodds/hyperodds-mcp`
- 对象：`stock`
- 地址示例：`hyperodds-b3e1842d@stock=NVDA`、`hyperodds-b3e1842d@stock=SPY`

## 提供的能力

仅提供按股票代码读取 Lighter 股票研究快照的对象 `stock`。解析地址中的股票代码后，调用上游工具 `odds_lighter_snapshot`，参数为 `{"symbol":"<代码>"}`，并将上游返回的结构化数据原样作为 `stock` 对象数据返回。代码大小写不敏感，输出时统一转为大写；格式限大写字母、数字、点和连字符，首字符须为字母，长度 1 至 10。

上游工具报错、未返回有效数据或数据不是 JSON 对象时，适配器返回错误，不把工具错误当作业务对象。该对象不属于搜索能力，因此未声明 `provides:["search"]`，也未声明搜索入口。

## 部署

网关使用远程 HTTP 传输直接连接 Hyperodds 托管 MCP 端点，不需要安装本地 npm 桥接包。只需将 `gateway.yaml` 中的 `hyperodds_stock` 源加入对应网关配置，并在 `extensions` 下启用 `hyperodds-b3e1842d`。每个原生工具单独绑定一个源实例，本适配器只绑定只读工具 `odds_lighter_snapshot`，不调用预测写入、交易或其他写操作。

## 凭据要求

该适配器不需要配置任何凭据或请求头，未使用环境变量占位符。Hyperodds 文档说明提供免费每日额度且无需注册账户，但额度与限流规则可能调整；若上游返回额度或鉴权错误，以适配器返回的读取失败为准。

## 未实现与未实测说明

- 本次材料没有给出 `government-record` 对应的工具清单、参数或响应 Schema，因此没有声明或实现相关对象，以免猜测接口。
- 材料仅给出了工具名称 `odds_lighter_snapshot` 以及文档中“研究 NVDA 和 SPY”的用法示例，没有附该工具的正式输入、输出 Schema；`symbol` 参数名和响应为 JSON 对象的处理方式依据文档语义实现，尚未在真实上游上实测。
- 未验证上游实际返回字段、缺少标的时的错误形态以及每日免费额度；代码对结构化内容和文本 JSON 均做了兼容解析。
- 未实现搜索或翻页：材料不足以确认可按关键词定位股票代码的上游只读接口。
