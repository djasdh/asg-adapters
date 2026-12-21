# OHLC.io 市场数据适配器

- 适配器 ID：`ohlc-io-market-data-ecf494c6`
- 上游：OHLC.io Market Data（官方 MCP Registry 名称 `io.ohlc/mcp`，仓库 `ohlc-io/ohlc-mcp`）
- 上游地址：`https://api.ohlc.io/mcp`（Streamable HTTP 远端 MCP，由 OHLC.io 托管，无需本地安装或启动服务）
- 部署方式：本适配器为网关插件，通过 `gateway.yaml` 中的 `ohlc_io_get_eod_prices` 源以 HTTP 方式直连上游 `get_eod_prices` 工具；不经过任何本地进程或 npm 包。
- 凭据要求：需要 OHLC.io 账号且套餐为 Developer 及以上（Free 套餐调用 MCP 会收到 `403 mcp-not-entitled`）。认证方式二选一：API Key（`Authorization: Bearer <OHLC_API_KEY>`）或 OAuth 2.1 动态客户端注册。网关配置使用环境变量 `OHLC_IO_API_KEY`，请将其值设置为完整的 `Bearer <你的 API Key>`（仅环境变量占位，不包含真实凭据）；若你的客户端/网关支持 OAuth，可省略该请求头。日报与新闻等数据集及历史深度还受套餐限制。
- 对象与地址：仅提供 `candle` 对象，地址形如 `ohlc-io-market-data-ecf494c6@candle=XNAS:AAPL/2026-09-01/2026-09-30`，即“交易所:代码 / 起始日 / 结束日”，由适配器转换为上游 `get_eod_prices` 调用。返回为指定区间的日线 K 线序列（`data.bars`），上游若只有对象形式则保留原始字段结构。
- 数据说明：交易所报价至少延迟 15 分钟，日线为收盘后数据，不应表述为实时行情。
- 未实测情况：本环境没有 OHLC.io 凭据，未实际调用上线接口。已从官方文档确认远端地址、认证方式、套餐限制与工具名 `get_eod_prices`；工具参数名（`symbol`、`from`、`to`）依据文档中的使用示例推定，响应字段名未在节选中完整给出，因此实现兼容数组及 `data`/`prices`/`bars`/`results` 等常见包裹结构，首次接入时应根据真实响应校验。其他对象（filing、news、price、stock）因未获得对应工具名称与参数模式，未实现，搜索能力亦未声明。
