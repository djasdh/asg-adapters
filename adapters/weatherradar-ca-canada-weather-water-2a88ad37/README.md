# WeatherRadar.ca 加拿大天气与水情适配器

## 上游与地址

- 上游：`ca.weatherradar/canada-weather`，WeatherRadar.ca Remote MCP Server，文档版本 v2.5.0。
- MCP 地址：`https://weatherradar.ca/mcp`。
- 传输：Streamable HTTP。
- 适配器 ID：`weatherradar-ca-canada-weather-water-2a88ad37`。
- 对象地址前缀：`weatherradar-ca-canada-weather-water-2a88ad37@`。
- 使用的只读原生工具：
  - `get_canada_weather_forecast`：天气对象。
  - `get_canada_weather_alerts`：预警对象。
  - `get_canada_historical_storm_log`：Bill 118 与历史风暴日志对象。

## 对象地址

- 天气：`weather=city=Toronto`、`weather=postal_code=M5V`、`weather=lat=43.6532&lon=-79.3832`。
- 预警：`alert=ALL` 读取全国当前预警；也可使用 `alert=city=Toronto`、`alert=postal_code=M5V` 或经纬度选择器。
- Bill 118：`bill=city=Toronto&date=2025-02-15`。日期必须为 `YYYY-MM-DD`，位置使用 `city`、`postal_code` 或成对的 `lat`/`lon`。
- 历史风暴日志：`log=city=Toronto&date=2025-02-15`。

`city`、`postal_code`、`lat`/`lon` 不能混用；经纬度必须是数字且在合法范围内。地址中的特殊字符可按 URL 查询参数规则进行百分号编码。

## 部署

将 `asg-extension.json`、`index.mjs` 和本说明作为扩展文件加载，并将 `gateway.yaml` 片段合并到网关配置。网关中为三个只读上游工具分别建立独立 MCP 实例，扩展标识使用适配器 ID。无需 `npx` 或 stdio 启动，当前上游为远端 HTTP。

## 凭据要求

根据上游 README，该服务公开、无需认证、只读，因此网关片段未设置 `headers`。不要在本文件或配置中写入实际凭据；如果未来上游要求认证，应使用 `env:变量名` 占位，并由运行环境提供对应变量。

## 未实测情况

本交付未在当前环境中实际连接 `https://weatherradar.ca/mcp`，也未运行网关端到端测试。工具名称、参数位置和业务含义依据所提供的上游 README 与仓库节选；响应数据按 MCP 结果原样透传，未针对具体响应字段做字段级裁剪或二次推断。Bill 118 与历史风暴日志共享同一个上游工具，因此两者返回的是同一历史风暴日志响应。若上游工具名、参数或返回结构发生变化，需要重新实测后再调整。
