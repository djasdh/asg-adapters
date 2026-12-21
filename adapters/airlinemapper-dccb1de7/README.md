# airlinemapper-dccb1de7

本扩展把 airlinemapper 的只读 MCP 能力包装为“机场搜索 + 对象读取”：搜索返回机场候选，已知 ref 可冷启动读取机场或航线，不依赖之前的搜索、会话或工具列表。

## 业务输入与输出

### 搜索：机场候选

- 输入：`query`，可填 IATA 代码、城市、机场名或国家，例如 `Lisbon`、`Heathrow`、`Japan`；另读取 `options.recallLimit` 作为返回上限。
- 输出：成功时为 `{ok:true, latencyMs, results:[{ref, text}]}`。每个候选的 `ref` 形如 `airlinemapper-dccb1de7@airport=LHR`，可直接读取；`text` 为单行摘要。
- 上游工具：`search_airports`，参数为 `{query, limit}`。`recallLimit` 被限制在 1–25；未提供或不是整数时使用 10。
- 中间转换：解析 MCP 的 `structuredContent` 或文本 JSON；递归展开数组、包装对象和以 IATA 代码为键的映射；只保留能确认三位 IATA 代码的记录，按代码去重，并生成可解析的 `airport` ref。
- 失败：返回 `{ok:false, latencyMs, error:{kind:"api", message}}`，不抛给调用方。

### 对象 `airport`

- ref：`airlinemapper-dccb1de7@airport=<IATA>`，例如 `airlinemapper-dccb1de7@airport=LHR`、`airlinemapper-dccb1de7@airport=JFK`。
- 上游工具：`lookup_airports`，参数为 `{codes:[代码]}`。
- 中间转换：将代码转为大写；从响应中定位与代码匹配的记录，支持 `airports`/`results` 等数组包装以及按代码键控的映射。返回 `{type:"airport", data:{...上游记录, code}}`。
- 保真说明：除统一补充的 `code` 外，字段名和值保持上游原样；架构只强制 `code`，其余字段允许存在但不臆造。
- 错误：地址格式不符抛 `OBJECT_INVALID_REF`；无匹配记录抛 `OBJECT_NOT_FOUND`；上游错误按内容识别，认证或登录问题抛 `OBJECT_AUTH_REQUIRED`，其余抛 `OBJECT_UPSTREAM_ERROR`。

### 对象 `route`

- ref：`airlinemapper-dccb1de7@route=<IATA>-<IATA>[-<IATA>...]`，例如 `airlinemapper-dccb1de7@route=LHR-JFK`、`airlinemapper-dccb1de7@route=JFK-FRA-SAW`。两段为直飞航线，三段及以上为经停航线。
- 上游工具：`measure_routes`，参数为 `{routes:[规范化航线]}`。
- 中间转换：去除连字符两侧空白并转为大写；从响应中定位对应航线记录；返回 `{type:"route", data:{...上游记录, route}}`。上游说明该工具返回大圆距离和初始航向，经停航线还会返回直飞距离和绕行系数；扩展不重算这些值，也不猜测其字段名。
- 错误：地址不是至少两个三字母代码抛 `OBJECT_INVALID_REF`；响应中找不到对应航线抛 `OBJECT_NOT_FOUND`；认证类上游错误抛 `OBJECT_AUTH_REQUIRED`，其余抛 `OBJECT_UPSTREAM_ERROR`。

## 上游工具汇总

| 上游工具 | 用途 | 绑定实例 |
| --- | --- | --- |
| `search_airports` | 搜索机场候选 | `airlinemapper_search_airports` |
| `lookup_airports` | 按 IATA 代码读取机场对象 | `airlinemapper_lookup_airports` |
| `measure_routes` | 按航线字符串读取航线测量对象 | `airlinemapper_measure_routes` |

三个工具均为上游标注的只读工具。`create_map`、`update_map`、`export_map` 不在本适配器中使用；`show_map`、`get_export` 需要由写工具或过往会话产生的 `map_id`、`export_id`，无法从只读冷启动路径取得真实可验证的示例，因此没有声明 `map` 或 `pdf` 对象，也没有伪造示例 ID。

## 搜索运行时

- `engine.id`：`gateway.search:airlinemapper-dccb1de7`
- `engine.group`：`gateway.search`
- `engine.name`：`airlinemapper-dccb1de7`
- `engine.runtime.kind`：`search`

## 网关绑定

`gateway.yaml` 把三个原生工具分别绑定为私有 `adapter_only` MCP 源，均指向远端 Streamable HTTP 端点 `https://www.airlinemapper.com/api/mcp`，超时 30 秒；扩展键严格为 `airlinemapper-dccb1de7`，`mcp_sources` 覆盖上述三个实例。

## 部署与凭据

- 将四个文件放入同一扩展包，按网关的扩展部署流程加载 `asg-extension.json` 和 `index.mjs`，并把 `gateway.yaml` 片段合并到网关配置；运行环境需能访问 `https://www.airlinemapper.com`。
- 当前绑定未设置认证头，因为上游文档说明无需账号即可使用基础制图相关能力，且上述三个工具均为只读查询工具。若实际部署要求 OAuth 访问令牌，应由部署者在网关侧为对应远端源设置 `Authorization` 请求头，并仅用 `env:变量名` 占位注入，不要把令牌写入仓库或本文件。
- 本说明不包含任何实际凭据。

## 未实测情况

- 未在真实网关或真实网络环境中执行端到端调用；没有 airlinemapper 账号或令牌。
- 上游只提供了工具清单、输入 Schema 和文字说明，没有提供实际响应样例。扩展对响应采用保守的结构遍历：能识别常见数组包装和按代码键控的对象，但除 `code`、`route` 外不假设返回字段名。
- 若上游实际响应不是 JSON，或记录结构超出上述遍历方式，搜索会返回空候选或失败信息，对象读取会报解析错误或 `OBJECT_NOT_FOUND`，需要在获得真实响应后调整解析逻辑。
