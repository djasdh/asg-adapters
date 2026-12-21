# World Weather Online 适配器

## 上游与身份

- 适配器 ID：`world-weather-online-e70a6a9e`
- 上游 MCP：World Weather Online（`WorldWeatherOnline/wwo-mcp`）
- 上游地址：`https://mcp.worldweatheronline.com/mcp`
- 协议：Streamable HTTP
- 本适配器只读，不调用任何写操作。

## 对象与工具映射

| 对象类型 | 引用示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `weather` | `world-weather-online-e70a6a9e@weather=London,UK` | `get_weather` | 当前天气与 3 天预报，3 小时间隔，不请求空气质量与预警 |
| `historical` | `world-weather-online-e70a6a9e@historical=Paris,France;2025-07-01;2025-07-03` | `get_historical_weather` | 历史天气，起始日期不得早于 `2008-07-01`，可选结束日期，跨度不超过 30 天，按 24 小时间隔读取 |
| `marine` | `world-weather-online-e70a6a9e@marine=Cornwall,UK` | `get_marine_weather` | 海洋天气预报，包含潮汐，3 小时间隔 |
| `ski` | `world-weather-online-e70a6a9e@ski=Chamonix,France` | `get_ski_weather` | 滑雪天气预报，3 小时间隔 |

地点可写为城市、邮编或经纬度等上游支持的格式。含分号、斜杠等特殊字符时请使用 URL 编码；分号是历史天气引用中地点与日期的分隔符，因此地点中的分号必须编码为 `%3B`。

上游工具返回的 JSON 中 `data` 对象会作为适配器对象数据返回。`weather` 要求存在非空的 `current_condition` 和 `weather`；其余对象要求存在非空的 `weather`。缺少这些数据时按响应异常处理。

## 搜索能力

本适配器未声明搜索能力。上游虽然列出了 `search_location` 工具，但节选材料没有提供其参数 Schema，无法可靠实现查询参数映射，因此仅提供可直接按引用读取的对象。

## 部署与凭据

1. 部署前设置环境变量 `WWO_API_KEY`，值为有效的 World Weather Online API Key。
2. 网关配置中的四个上游工具均通过远端 MCP 地址访问，API Key 由 URL 查询参数 `key=env:WWO_API_KEY` 占位注入，配置文件不包含实际密钥。
3. 确认所用网关版本会把 URL 中的 `env:WWO_API_KEY` 展开为环境变量值；如果不展开，需要在网关侧按平台支持的凭据注入方式调整该查询参数。
4. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 一并部署。历史天气请求超时设置为 60 秒，其余为 30 秒。

## 未实测与限制

- 未使用真实 API Key 调用上游，也未在完整网关环境中实测，因此连通性、凭据注入和超时配置需要部署后验证。
- 仅实现了节选中具备参数 Schema 的四个工具；`get_astronomy`、`get_timezone`、`get_climate_averages` 和 `search_location` 未暴露为对象或搜索能力。
- 错误码 `OBJECT_AUTH_REQUIRED` 与 `OBJECT_NOT_FOUND` 依据上游错误文本中的常见关键词推断；其他上游工具错误统一映射为 `OBJECT_UPSTREAM_ERROR`。
- 默认天气为 3 天、历史为 24 小时间隔等固定选项是为了保持引用稳定；当前引用语法不提供调整这些选项的入口。
