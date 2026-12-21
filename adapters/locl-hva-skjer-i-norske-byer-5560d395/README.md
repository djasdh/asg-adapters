# Locl 挪威城市活动与场所适配器

适配器 ID：`locl-hva-skjer-i-norske-byer-5560d395`

## 上游与地址

- 上游：Locl – hva skjer i norske byer，仓库 `BotPuppetMaster/locl-mcp`，材料所给修订 `bb4cb94fa26bb7a7316d637498fa084e1ec12701`，版本 `1.0.2`。
- MCP 地址：`https://locl.no/api/mcp`，Streamable HTTP，无状态 JSON 响应。
- 凭据：不需要。无账号、无 API key，配置中不包含任何实际凭据。
- 访问方式：只读。适配器只调用 `whats_on`、`open_now`、`search_venues`，不调用任何写操作。

## 对象与地址

上游的三个查询工具都要求 `city`，且材料未给出单个活动、地点或场地的稳定 ID，也没有按 ID 冷启动读取的工具。因此本适配器把查询条件本身作为可冷启动的地址。`resolve` 直接执行对应上游工具，并返回其实际 `structuredContent`；不会伪造 ID、拆分不存在的实体或生成不可解析的引用。

| 对象 | 地址形式 | 上游工具 |
|---|---|---|
| `event` | `locl-hva-skjer-i-norske-byer-5560d395@event?city=Oslo&when=weekend&limit=15` | `whats_on` |
| `place` | `locl-hva-skjer-i-norske-byer-5560d395@place?city=Trondheim&limit=20` | `open_now` |
| `venue` | `locl-hva-skjer-i-norske-byer-5560d395@venue?city=Stavanger&guests=80` | `search_venues` |

地址使用标准查询串编码；未知参数、重复参数、缺失必填城市、越界数值或非法枚举会以 `OBJECT_INVALID_REF` 拒绝。上游工具错误或响应无法解析为对象时抛出 `UPSTREAM_ERROR`。`data` 是查询结果对象，不是单个实体；具体字段以上游响应为准。

参数来自上游 README：

- `whats_on`：必填 `city`；可选 `when` 为 `now`、`today`、`tonight`、`tomorrow`、`weekend`、`week`；可选 `category`、`free_only`、`limit`（1–50）。
- `open_now`：必填 `city`；可选 `lat` 与 `lng`（必须成对）、`category`、`limit`。
- `search_venues`：必填 `city`；可选 `type`、`query`、`guests`、`limit`。

`list_cities` 存在，但本适配器没有需要它的对象地址，因此未绑定。未注册 `search` 引擎：三个上游查询都强制要求城市，材料没有提供可靠的自由文本到城市解析规则，直接使用对象地址更准确。

## 部署

将 `gateway.yaml` 合并到网关配置，并将 `index.mjs`、`asg-extension.json` 按网关的扩展目录约定部署。三个原生工具各自绑定一个远端 MCP 实例，全部经 `ctx.mcp.call` 访问，不需要环境变量或密钥。

## 未实测与限制

- 本次未向上游发起真实网络请求，未实测可用性、实际响应字段、空结果形态和错误文本。
- 材料只提供了工具名称、用途和入参说明，没有提供完整输出 Schema；因此实现不裁剪或重命名字段，也不提取单条记录的内部 ID。
- 查询地址的结果会随日期、当前时间和上游数据变化；它不是永久不变的单个活动或地点标识。
- 上游数据限制：活动由主办方日历夜间采集，覆盖未来四周；地点营业时间来自 OpenStreetMap；限流为每 IP 每分钟 120 次、每天 5,000 次，超限返回 HTTP 429。
- 活动文本和图片归主办方所有；地点与场地数据来自 OpenStreetMap，© OpenStreetMap contributors，ODbL。
