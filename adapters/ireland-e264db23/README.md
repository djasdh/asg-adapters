# ireland-e264db23

本扩展包把 Ireland MCP 的公开只读能力封装为三个业务对象和一个搜索入口。平台身份与适配器身份分开：manifest 的 `id` 与网关 `extensions` 键均为 `ireland-e264db23`，搜索运行时名称为 `ireland-e264db23`，搜索运行时 ID 为 `gateway.search:ireland-e264db23`。

## 对外业务能力

### 搜索：爱尔兰地名与地图

- 业务输入：一个 2–80 字符的英文或爱尔兰文地名；`options.recallLimit` 映射为上游返回条数，限制在 1–20，默认 10。
- 业务输出：`{ ok, latencyMs, results: [{ ref, text }] }`。每个候选的 `ref` 形如 `ireland-e264db23@map=<纬度>,<经度>`，可直接冷启动读取 `map` 对象。
- 上游工具：`geohive_locate`，参数 `{ name, limit }`。
- 空结果处理：上游返回 `NOT_FOUND` 时搜索仍返回 `ok: true` 与空数组；其他上游错误返回 `{ ok: false, error: { kind: 'api', message } }`。
- 说明：这是精确地名检索，不是全文自然语言搜索；支持城镇与城镇地。候选文本会压成单行。

### 对象 law

- 业务输入：`ireland-e264db23@law=celex:<CELEX编号>` 或 `ireland-e264db23@law=eli:<ELI地址>`。
- 中间转换：适配器用上游相同格式的正则校验 CELEX/ELI，然后只传 `{ celex }` 或 `{ eli }`，不把完整对象地址传给上游。
- 上游工具：`eu_law_lookup`。
- 业务输出：`data.query`、`data.documents`、`data.total`。同一标识可能匹配多个 Cellar 作品记录，适配器不会擅自只取第一条。
- 示例：`ireland-e264db23@law=celex:32016R0679`。

### 对象 map

- 业务输入：`ireland-e264db23@map=<纬度>,<经度>`，坐标系为 WGS84，范围限制在爱尔兰周边。
- 中间转换：从地址解析出数值型 `lat`、`lon`，调用上游边界查询工具。
- 上游工具：`geohive_boundaries_at_point`，参数 `{ lat, lon }`。
- 业务输出：上游响应的 `data`，包含县、地方当局、议会选区、地方选举区、选举分区、小区域、居民点等边界归属。
- 关联对象：仅通过 `links.weather` 提供同一坐标的天气引用，不预取天气。

### 对象 weather

- 业务输入：`ireland-e264db23@weather=<纬度>,<经度>`。
- 中间转换：从地址解析出 `lat`、`lon`，调用上游跨源只读入口；适配器只抽取天气相关字段，丢弃该入口附带的人口、边界、古迹等其他对象数据。
- 上游工具：`ireland_snapshot`，参数 `{ lat, lon }`。
- 业务输出：`place`、`county`、`lat`、`lon`、`nearest_met_station`、`forecast`、`national_warnings`。若 `forecast` 是错误结构则整体抛错，不把工具错误伪装成天气数据。
- 关联对象：仅通过 `links.map` 提供同一坐标的地图引用。

## 上游绑定与网关配置

所有上游调用均通过 `ctx.mcp.call` 只读访问远端 Streamable HTTP 服务 `https://irishopendata.ie/api/mcp`。由于托管站点默认不列出全部按源分组工具，连接 URL 增加 `?toolsets=geohive,eu-law`，以暴露 `geohive_*` 与 `eu_law_lookup`；`ireland_snapshot` 属于始终列出的跨源工具。

`gateway.yaml` 为四个原生工具各建一个私有绑定实例，全部设置 `adapter_only: true`：

| 网关来源键 | 上游工具 |
| --- | --- |
| `ireland_boundaries_at_point` | `geohive_boundaries_at_point` |
| `ireland_locate_place` | `geohive_locate` |
| `ireland_eu_law_lookup` | `eu_law_lookup` |
| `ireland_snapshot` | `ireland_snapshot` |

`extensions.ireland-e264db23.mcp_sources` 列出以上四个来源键，无重复且均属于 `search.sources`。

天气对象使用 `ireland_snapshot` 是可从所给材料直接核验天气字段的入口；该上游入口会在服务端额外计算人口和边界等内容。适配器在返回前将其过滤掉，但无法避免上游内部读取。若后续材料给出独立的 Met Éireann 天气预报工具 Schema，应改为直接绑定该工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展包目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 确认运行环境可以出站访问 `https://irishopendata.ie`。
4. 无需安装额外 npm 依赖；`index.mjs` 是单文件 ESM，仅使用平台注入的 `ctx.mcp.call`。

## 凭据要求

本扩展仅访问公开只读远端，不需要 API Key、Cookie、OAuth 或登录凭据。网关配置中也没有任何密钥占位或真实凭据。

## 错误处理

- 地址格式错误、坐标超出爱尔兰范围：抛出 `OBJECT_INVALID_REF`。
- 上游返回 `NOT_FOUND`：对象读取转换为 `OBJECT_NOT_FOUND`。
- 上游返回 `BAD_ARGS`：对象读取转换为 `OBJECT_INVALID_REF`。
- 上游返回鉴权类错误：转换为 `OBJECT_AUTH_REQUIRED`。
- 上游网络失败、非 JSON 内容或响应缺少 `data`：抛出 `OBJECT_UPSTREAM`。
- 搜索运行时不抛异常给网关，失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

## 未实测情况

本次交付未连接真实远端执行端到端调用，也未验证 `?toolsets=geohive,eu-law` 在 ASG 网关实际加载器中的最终行为。示例地址来自上游代码与 Schema 中出现的标识和坐标，但未在本次任务中实测。实际部署后应重点验证：`geohive_locate` 对示例地名是否返回候选、`eu_law_lookup` 对 CELEX 示例是否可读、托管端是否按 URL 查询参数暴露 `geohive_*` 与 `eu_law_lookup`，以及 `ireland_snapshot` 返回的天气字段结构是否与当前上游一致。
