# Open-Meteo 天气适配器（open-meteo-cmer81）

## 上游

- 上游项目：`github:cmer81/open-meteo-mcp`，修订 `2df6d9673c82a8de0462d48591dff62bf8387e52`
- npm 包：`open-meteo-mcp-server@2.5.8`
- 上游 MCP 传输：stdio
- 公开数据服务：Open-Meteo（默认访问其公开天气 API，不需要 API Key；免费额度适用于非商业用途）
- 适配器只调用上游的三个只读工具：`weather_forecast`、`geocoding`、`weather_archive`

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 放入适配器部署目录。
2. 运行环境需要 Node.js 22 或更高版本、可用 `npx`，以及访问 npm 与 Open-Meteo 的网络。
3. `gateway.yaml` 为三个原生工具分别启动独立的 stdio MCP 进程，命令为：

   `npx -y -p open-meteo-mcp-server@2.5.8 open-meteo-mcp-server`

   首次启动会下载固定版本包，单次调用超时为 30 秒。
4. 不需要为适配器配置任何凭据环境变量，也不应在仓库中写入凭据。

## 凭据要求

上游 README 声明无需 API Key。适配器的 `gateway.yaml` 未配置 Authorization、API Key 或其他密钥；如果未来改为自建带鉴权的远端服务，应通过网关的环境变量占位符另行配置，不能写入明文。

## 可寻址对象

- `open-meteo-cmer81@forecast=<纬度>,<经度>`
  - 示例：`open-meteo-cmer81@forecast=52.52,13.41`
  - 调用 `weather_forecast`，读取 2 天逐时温度、降水以及逐日最低、最高温度；`timezone` 为 `auto`。
- `open-meteo-cmer81@geocoding=<地点名称或邮编，需 URL 编码>`
  - 示例：`open-meteo-cmer81@geocoding=Berlin`
  - 调用 `geocoding`，使用上游默认返回数量，并返回匹配地点列表。
  - 若首条结果包含合法经纬度，会生成到该地点天气预报及 2024-01-01 至 2024-01-07 历史天气的业务链接。
- `open-meteo-cmer81@weather_archive=<纬度>,<经度>,<YYYY-MM-DD>,<YYYY-MM-DD>`
  - 示例：`open-meteo-cmer81@weather_archive=52.52,13.41,2024-01-01,2024-01-07`
  - 调用 `weather_archive`，读取日期范围内的逐时温度和降水。

所有响应保留上游字段。上游响应超过 25,000 字符时可能截断并附带 `truncated`、`truncation_message`；适配器按原样返回。

## 未实测说明

本适配器依据任务提供的 Open-Meteo MCP README、`package.json` 与源码节选编写，**未在本环境实际启动上游 MCP 或连通 Open-Meteo 进行端到端验证**。因此未确认当前网络下 npm 下载、上游进程启动、具体参数校验与实时接口可用性；部署前应使用上述公开示例（无需凭据）做一次冷启动读取验证。未能读取或解析时，适配器会抛出错误，而不是返回空对象。
