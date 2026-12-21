# DailyMeteo ASG 适配器

## 身份与上游

- **ASG 适配器身份**：`dailymeteo-45d5dee6`
- **上游项目**：GitHub `srpp011/dailymeteo-mcp`，版本 `0.3.0`
- **上游托管 MCP 地址**：`https://mcp.gilab.rs/mcp`，传输方式为 Streamable HTTP
- **数据平台**：DailyMeteo，`https://app.dailymeteo.com/`

本适配器以只读方式调用 DailyMeteo 上游 MCP 的 `find_location`、`get_weather` 和 `get_climate_normals`，不调用账户、积分、历史点数据请求、区域下载、Zenodo 下载或其他写操作。

## 可寻址对象

| 类型 | 地址格式 | 示例 | 上游工具 | 凭据 |
|---|---|---|---|---|
| `location` | `dailymeteo@location=<URL 编码地名>` | `dailymeteo@location=Belgrade` | `find_location` | 无需凭据 |
| `climate` | `dailymeteo@climate=<纬度>,<经度>` | `dailymeteo@climate=44.8125,20.4612` | `get_climate_normals` | 无需凭据 |
| `weather` | `dailymeteo@weather=<纬度>,<经度>` | `dailymeteo@weather=44.8125,20.4612` | `get_weather` | 月度、年度值无需凭据；若使用日值则需上游 API key 或积分 |

`location` 解析后会返回规范化地点记录，并给出同一坐标的 `weather` 与 `climate` 引用。`weather` 与 `climate` 互相提供同坐标的关联引用。所有引用均可直接冷启动解析，不依赖先前的查询或会话。

地名地址使用 URL 编码，例如 `Novi%20Sad`。坐标地址只接受合法的十进制度数经纬度，纬度范围为 -90 到 90，经度范围为 -180 到 180。

## 部署

将 `gateway.yaml` 加载到网关即可。上游是远程 Streamable HTTP 服务，因此不需要 `npx`、`uvx`、Docker 或本地 Python 运行时。三个上游工具分别绑定为独立 MCP source，并全部列入 `extensions.dailymeteo-45d5dee6.mcp_sources`。

## 凭据要求

- `location` 和 `climate` 使用上游公开能力，不需要任何凭据。
- `weather` 不向 `get_weather` 传递粒度等可选参数，因此具体返回口径由上游默认值决定。按照上游 README，月度和年度值免费，日值需要 API key 并消耗积分。
- 当前 `gateway.yaml` 未发送 `X-DailyMeteo-Api-Key`。如需允许上游日值调用，可在对应 source 的 `transport` 下配置 `headers`，使用 `X-DailyMeteo-Api-Key: "env:DAILYMETEO_API_KEY"`，由部署环境注入密钥；不要把实际密钥写入配置文件。
- 本适配器不提供账户、积分、历史点数据请求或区域下载能力。若上游因缺少凭据、积分不足或权限不足而拒绝请求，解析器返回 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

本文件与代码依据所给上游 README、仓库元数据和托管地址编写，未在编写环境中连接上游做端到端实测。材料未提供上游工具的完整输入 Schema，因此适配器只发送最小参数：`find_location` 发送 `query`，`get_weather` 与 `get_climate_normals` 发送 `latitude`、`longitude`，其余参数依赖上游默认值。上游若改变参数名、默认口径或返回结构，应重新验证后再用于生产。
