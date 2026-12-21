# CheckChinaTransit 中国过境免签适配器

- 适配器 ID：`checkchinatransit-china-24-240-hour-5a68f94d`
- 上游：CheckChinaTransit — China 24/240-Hour Visa-Free Transit Compliance Engine
- 上游 MCP 注册名：`com.checkchinatransit/mcp`，版本 `1.0.1`
- 上游仓库：https://github.com/AbigailDavised/checkchinatransit-mcp
- 上游地址：`https://checkchinatransit.com/api/mcp`（`streamable-http`，远端 HTTP）
- 上游说明：无状态服务，8 个工具均为公开只读工具

## 对象与调用链

| 对象类型 | 地址格式 | 上游工具 | 输入参数 |
| :--- | :--- | :--- | :--- |
| `transit` | `checkchinatransit-china-24-240-hour-5a68f94d@transit=<nationality>` | `check_china_twov_nationality_eligibility` | `nationality` |
| `route` | `checkchinatransit-china-24-240-hour-5a68f94d@route=<inboundFrom>~<outboundTo>` | `validate_third_country_itinerary_rule` | `inboundFrom`、`outboundTo` |

实际可冷启动读取的示例：

- `checkchinatransit-china-24-240-hour-5a68f94d@transit=United%20States`
  上游 README 给出了该国籍的实调用响应样例，包含 `nationality`、`twov240HourEligible`、`direct24HourEligible`、`summary`、`countriesGuideUrl`、`calculatorUrl`。
- `checkchinatransit-china-24-240-hour-5a68f94d@route=United%20States~Japan`
  按上游参数含义表示“美国出发、经中国大陆、前往日本”的三点航线。

地址中的参数值建议使用 URL 编码（如空格写作 `%20`，也兼容 `+` 与原始空格）。适配器只通过 `ctx.mcp.call` 读取上述两个只读工具，不调用任何写操作。

## 凭据与部署

- 上游文档声明所有工具公开、免费、无需 API Key 或用户凭据；`gateway.yaml` 未配置 `Authorization` 头。
- 若上游后续改为需要鉴权，只能在网关配置中用 `env:变量名` 占位，例如 `Authorization: "env:CHECKCHINATRANSIT_TOKEN"`，不要把真实密钥写入配置或文档。
- 部署时网关需要能出站访问 `https://checkchinatransit.com/api/mcp`。由于上游是远端 Streamable HTTP 服务，配置直接使用 `transport: {type: http, url: ...}`，未使用 npm 包或 stdio。
- 两个原生工具分别绑定为独立实例，并全部列入本扩展的 `mcp_sources`。

## 错误处理

- 地址格式错误、缺少 `~`、编码非法或参数为空：抛出 `OBJECT_INVALID_REF`。
- 上游工具返回 `isError`，或未返回可解析的对象数据：抛出 `UPSTREAM_ERROR`，不会把工具错误当作业务对象返回。
- 正常响应优先取 `structuredContent`；如果没有，则解析通知内容中的 JSON 文本；数据按上游原始字段透传。

## 范围与未实测情况

- 本次交付未实际联网调用上游。`transit` 的字段与成功样例来自上游 README 记录的 JSON-RPC 生产响应；`route` 仅确认了工具名、参数名和业务用途，材料未给出其输出字段，因此其 Schema 保持通用对象并原样透传。
- `route` 的 `inboundFrom` / `outboundTo` 具体接受的名称写法（国家英文名、地区名或代码）未在材料中给出完整枚举，示例使用与 `transit` 样例一致的英文国家名，属于按文档格式构造，未实测。
- 上游其余 6 个工具（24 小时规则计算、停留截止时间计算、口岸片区查询、航司值机清单、签证照片规格、30 天单边免签对比）未映射为对象：它们不属于本次要求的 `transit` / `route` 业务对象，或缺少可独立寻址的稳定标识，本适配器不假设其能力。
- 上游未提供列表或检索工具，无法枚举全部国籍或航线，因此不声明 `provides:["search"]`，也不提供搜索端口；引用需直接给出参数值。上游材料未涉及分页，两个对象均不返回翻页链接。
- 上游政策与字段可能变化，实际部署前建议在目标网络环境对两个对象各做一次真实读取验证。
