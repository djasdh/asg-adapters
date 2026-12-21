# weather-geo-intel-6e00d599

美国天气与地质情报适配器，对应上游 **Weather & Geo Intel MCP**（Datakoot，`datakoot/weather-intel-mcp`，文档版本 `2.1.1`，修订 `4b729ad1aa14a2bb0211a16f3db418b426459e47`）。

## 上游与地址

- 上游名称：Weather & Geo Intel MCP（美国天气预报、灾害预警、地震等公共数据）
- 传输方式：远端 Streamable HTTP
- 上游地址：`https://weather.datakoot.com/mcp`
- 数据来源：NWS/NOAA、USGS（公开政府数据）

## 可寻址对象

| 对象 | 地址格式 | 示例 | 上游工具与参数 |
|---|---|---|---|
| `weather` | `weather-geo-intel-6e00d599@weather=<纬度>,<经度>` | `weather-geo-intel-6e00d599@weather=36.37,-94.21` | `weather_forecast`，传入 `lat`、`lon` |
| `alert` | `weather-geo-intel-6e00d599@alert=<两位州代码>` | `weather-geo-intel-6e00d599@alert=TX` | `weather_alerts`，传入大写州代码 `state` |
| `earthquake` | `weather-geo-intel-6e00d599@earthquake=recent` | `weather-geo-intel-6e00d599@earthquake=recent` | `earthquakes`，无筛选参数 |

三个对象均为动态上游数据，已知固定格式的 ref 即可冷启动读取，不依赖此前的搜索、工具列表或会话状态。地址中的经纬度会校验范围；州代码会被规范为大写。上游返回的预报、预警和地震内容保持原始结构，包在 `data.forecast`、`data.alerts`、`data.result` 中返回，不自行改写字段或伪造子对象 ID。

## 部署

将 `asg-extension.json`、`index.mjs` 交给 ASG 平台加载，并将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。上游是远端 HTTP 服务，不需要本地进程、`npx`、npm 包或环境变量；每个被调用的原生工具都单独绑定了一个 `adapter_only` 实例。

适配器只读，只通过 `ctx.mcp.call` 调用上游，仅使用 `weather_forecast`、`weather_alerts`、`earthquakes` 三个读取工具，不调用任何写操作，也不调用未使用的 `geocode`、`weather_current`、`elevation`。

## 凭据要求

上游公开说明为无密钥服务，因此本适配器不要求 API Key、OAuth 或 Cookie，`gateway.yaml` 中未配置 `headers` 或密钥环境变量。如未来部署环境要求额外标头，应通过网关的 `env:NAME` 占位引用提供，不要把实际凭据写入仓库或 manifest。

## 未实测与边界说明

- 本交付未对线上上游执行实际调用；实现依据公开工具清单与 README 中的工具名、用途和示例参数编写。
- `weather_forecast` 的 `lat`/`lon` 参数与文档中的示例调用一致；返回体按 MCP `structuredContent` 优先、其次 JSON 文本、最后纯文本包装的方式解析，不假设具体预报字段名。
- `weather_alerts` 使用文档所述的两位美国州代码作为 `state` 参数，适配的是“某州当前生效预警集合”，不是单条预警 ID。
- `earthquake=recent` 依赖 `earthquakes` 在无筛选参数时返回默认近期结果；由于材料未公布震级、时间窗和区域筛选的确切参数名，本适配器未开放这些筛选，也未将地震列表拆成未经证实的单条地震 ref。
- 上游未公布足够的参数与返回结构以支持可靠的检索能力，因此 `provides` 为空，未注册搜索入口。
- 上游工具错误会转换为 `UPSTREAM_ERROR`，空或不可解析响应会转换为 `UPSTREAM_BAD_RESPONSE`，地址格式错误会转换为 `OBJECT_INVALID_REF`；不会把工具错误或空壳数据当作业务对象返回。
