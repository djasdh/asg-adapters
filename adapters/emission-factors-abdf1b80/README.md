# Emission Factors 适配器

- 适配器 ID：`emission-factors-abdf1b80`
- 上游：`rozetyp/emission-factors-mcp` 对应的托管 MCP 服务
- 上游地址：`https://emission-factors.com/mcp`（Streamable HTTP）
- 来源仓库：https://github.com/rozetyp/emission-factors-mcp
- 上游版本：1.9.0

## 业务对象

### emission

地址：`emission-factors-abdf1b80@emission=<ZIP>[?year=2023|2024]`

按美国 ZIP 读取 EPA eGRID 电网排放因子。`year` 省略时由上游使用 2023；可选 2024（README 说明为基于 EPA 代码的 2024 数据，非 EPA 正式 edition）。调用上游 `lookup_emission_factor`。

示例：
- `emission-factors-abdf1b80@emission=94105`
- `emission-factors-abdf1b80@emission=80202?year=2024`

### carbon

地址：`emission-factors-abdf1b80@carbon=<ZIP>?kwh=<用电量>[&renewable=<可再生电量>]`

按 ZIP、年用电量（kWh）和可选可再生电量（kWh）调用上游 `calculate_emissions`，返回 Scope 2 位置法与市场法计算结果。该对象是由参数派生的计算视图，不是固定的实体站点；结果通过 `grid_factor` 链接关联到同一 ZIP 的 `emission` 对象。

示例：
- `emission-factors-abdf1b80@carbon=94105?kwh=100000`
- `emission-factors-abdf1b80@carbon=94105?kwh=100000&renewable=20000`

## 凭据与限制

- 无需 API key、无需注册，属于无凭据公开服务；网关配置没有设置任何认证头。
- 上游按 IP 限流，文档写明 2,000 请求/小时。
- 仅使用只读工具，不调用任何写操作。

## 部署

`gateway.yaml` 将两个原生工具分别绑定为 `search.sources` 下的独立 MCP 实例，传输均为远端 Streamable HTTP，扩展键为 `emission-factors-abdf1b80`。镜像不可用时，上游 README 也提供本地 stdio 启动方式，但本适配器未采用。

## 未实测说明

本适配器仅依据任务提供的 README、工具列表节选和 Schema 编写，未在真实网络环境调用托管端点验证。`lookup_emission_factor` 的输入约束与返回说明来自文档；`calculate_emissions` 的 Schema 在节选中被截断，其 `zip`、`kwh`、`renewable_kwh` 参数名依据 README 和描述使用，返回结构未逐字段核对。实现直接返回上游 `structuredContent`（或内容 JSON），不对业务字段做二次猜测或补造。网络可达性、实际响应字段、限流状态及 2024 数据可用性均需部署后确认。
