# 渥太华交通与道路适配器

适配器 ID：`ottawa-transit-abff5440`。

## 上游

- 项目：`henrylee746/ottawamcp`（Ottawa transit）
- 上游 npm 包：`@ottawamcp/server@0.6.2`
- 远端 MCP 地址：`https://ottawa-trip-planner.fly.dev/mcp`（Streamable HTTP）
- 固定修订：`63824daad55ad2c26db7b429c93c6eba90871789`
- 数据来源：OC Transpo 与 STO 的公开时刻表、实时数据，以及渥太华市道路事件和 Park & Ride 数据。该项目为非官方项目。

## 对象与调用

| 对象 | 地址示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `transit` | `ottawa-transit-abff5440@transit=stop:3011` | `next_departures` | 按 4 位站点编号读取下一班车、时刻表及提醒。`3011` 为 Tunney's Pasture 示例站点。 |
| `event` | `ottawa-transit-abff5440@event=near:45.4215,-75.6972` | `road_events` | 读取该坐标附近的道路施工、活动和事件。结果是位置快照，事件不是单独可寻址对象。 |
| `park` | `ottawa-transit-abff5440@park=near:45.4215,-75.6972` | `park_and_ride` | 读取该坐标附近的 Park & Ride 停车场。结果是位置快照，停车场不是单独可寻址对象。 |

调用参数在适配器内部完成转换：站点引用转为 `{ stop_code }`，坐标引用转为 `{ lat, lon }`。坐标必须是合法经纬度。

上游结果优先读取 `structuredContent`；没有时解析文本内容中的 JSON；若文本不是 JSON，则原样放入 `{ text }`。上游工具返回 `isError` 时适配器抛出 `OBJECT_UPSTREAM_ERROR`，地址或坐标无效时抛出 `OBJECT_INVALID_REF`。未提供搜索能力，因为现有证据只支持按站点或坐标查询，不支持可靠的自由文本搜索。

## 部署

`gateway.yaml` 为三个原生工具分别绑定一个远端 MCP 实例，并统一挂到本扩展下。远端调用无需额外请求头，因此配置中没有密钥占位符。远端首次访问依赖部署方已启动的服务；若自行改用 npm 包部署，可参考：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "@ottawamcp/server@0.6.2"]
  env:
    OC_TRANSPO_API_KEY: "env:OC_TRANSPO_API_KEY"
```

本地首次启动需要下载约 20 秒的时刻表，30 秒超时对首次启动可能偏紧；远端方式不涉及本地数据构建。

## 凭据要求

- 使用文中远端地址时不需要 API Key。
- `OC_TRANSPO_API_KEY` 是上游可选的实时数据密钥，仅在自行以 stdio 部署并需要实时预测时使用；不配置时上游回退到时刻表。该变量只能通过 `env:` 引用，不得写入仓库。
- 远端是否配置了实时密钥由上游部署方决定；本适配器不假设实时预测一定可用，无密钥时仍可读取公开时刻表数据。

## 未实测情况

本适配器文件未在运行中的 ASG 网关或上游服务上实际执行验证，因此 `transit=stop:3011`、`event=near:45.4215,-75.6972`、`park=near:45.4215,-75.6972` 是待联调的公开示例，不代表已测得成功响应。工具名和站点字段来自上游公开说明，参数名 `stop_code`、`lat`、`lon` 及默认搜索半径需在上线前对照实际 MCP 工具 Schema 联调确认；响应体保持上游原始结构，不虚构事件 ID、停车场 ID 或分页链接。
