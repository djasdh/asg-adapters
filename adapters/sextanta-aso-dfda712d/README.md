# sextanta-aso-dfda712d

Sextanta ASO 的 ASG 单源适配器，适配器 ID 为 `sextanta-aso-dfda712d`，平台身份为 Sextanta ASO。

## 上游

- 名称：Sextanta ASO（MCP Registry：`com.sextanta/aso`）
- 仓库：https://github.com/kodsgn/sextanta-aso-mcp
- 修订：`87815dc998cdd493728374d3313a24380a2302b6`
- 地址：`https://api.sextanta.com/mcp`
- 传输：Streamable HTTP
- 凭据：上游 README 声明无需账户、无需 API Key；本适配器不配置任何请求头。

## 对象与地址

| 对象 | 类型 | 地址格式 | 上游工具 |
|---|---|---|---|
| `search-result` | collection | `sextanta-aso-dfda712d@search-result=<国家代码>/<查询词>` | `search_app_store` |
| `store` | object | `sextanta-aso-dfda712d@store=<应用数字 ID>` | `get_app` |
| `review` | object | `sextanta-aso-dfda712d@review=<标题>/<副标题>/<关键词字段>` | `check_metadata` |

- `search-result` 返回应用搜索结果集合，`data.items` 是引用记录，每项引用到 `store=<应用数字 ID>`；国家代码为两位小写字母，查询词需进行 URL 编码。
- `store` 通过应用数字 ID 冷启动读取，不依赖先执行搜索。
- `review` 的三个组成部分均需 URL 编码，用 `/` 分隔；标题不能为空，副标题和关键词字段可以为空。该地址编码的是检查输入，不依赖上游持久化 ID。
- 示例中的 `us/fitness`、`store=389801252`、`review=Fitness%20Coach/...` 均为可解析地址示例；`389801252` 是公开的 Instagram App Store 数字 ID，并非从上游响应推断。

## 搜索

`provides` 包含 `search`，引擎 ID 为 `gateway.search:sextanta-aso-dfda712d`。搜索运行时直接调用 `search_app_store`，固定使用美国区 `us`，返回单行文本和可独立读取的 `store` 引用；支持 `options.recallLimit` 截断结果。上游失败时返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

需要其他国家或完整搜索集合时，直接使用 `search-result=<国家>/<查询词>` 地址。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放在同一扩展目录，入口为 ESM，无第三方依赖。
2. 将 `gateway.yaml` 合并到网关配置，保留三个独立上游工具绑定，并确认扩展的 `mcp_sources` 同时列出三项。
3. 运行环境需允许访问 `https://api.sextanta.com/mcp`。

## 限制与未实测情况

- 上游 README 声明有按网络计算的每日调用与新增查询限制，重复查询可能命中缓存；本适配器未额外缓存。
- 未在真实网关或真实上游连接中实测。材料未提供各 MCP 工具完整的输入/输出 JSON Schema，本实现依据 README 中工具用途采用参数名 `query`、`country`、`app_id`、`title`、`subtitle`、`keywords`，并按常见字段名解析搜索结果。
- 未实测凭据要求、限流、错误文本、搜索响应字段及 `check_metadata` 的确切返回结构；若上游实际 Schema 与上述参数名不同，需要按真实 Schema 调整。未验证 `store=389801252` 的在线读取结果。
- 所有调用均为只读工具；未调用 `keyword_popularity`、`assistant_questions` 或任何写操作。
