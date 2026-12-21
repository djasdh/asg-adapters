# RouteAnyDay 航班搜索适配器

## 上游

- 上游服务：RouteAnyDay Travel Search
- MCP 地址：`https://routeanyday.com/mcp`（Streamable HTTP）
- 仓库：`https://github.com/routeanyday/travel`
- 上游版本：`1.3.0`
- 官方说明：无需账号或 API Key，公开文档声明可免费查询实时航班、酒店、景点与旅行 eSIM。

## 适配范围

本适配器只使用上游只读工具 `search_flights`，暴露一个可独立寻址的对象类型 `flight`，表示一次按航线与日期发起的实时航班查询。适配器不编造报价 ID，也不转存或解析上游的预订链接。

地址格式：

```text
routeanyday-travel-search-34d79e2e@flight=<出发IATA>:<到达IATA>:<出发日期>[:<返程日期>][:<成人数>]
```

示例：

```text
routeanyday-travel-search-34d79e2e@flight=JFK:LHR:2027-03-15
routeanyday-travel-search-34d79e2e@flight=JFK:LHR:2027-03-15:2027-03-22:2
routeanyday-travel-search-34d79e2e@flight=JFK:LHR:2027-03-15:2
```

IATA 代码使用大写三字母；日期使用 `YYYY-MM-DD`；成人数为 1 至 9。带返程日期时形成往返查询；“成人数”不带返程日期时直接写在日期之后。

## 搜索入口

搜索 ID：`gateway.search:routeanyday-travel-search-34d79e2e`

查询需包含两个大写 IATA 代码和至少一个日期，可再附第二个日期作为返程日期，并用 `2 adults` 或 `2 成人` 指定成人数。搜索返回一条可再次 `resolve` 的 `flight` 引用，正文为上游结果整理成的单行文本。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段放入 ASG 网关配置即可。`gateway.yaml` 通过远程 HTTP MCP 源绑定上游 `search_flights`，扩展 ID 为 `routeanyday-travel-search-34d79e2e`，不需要本地 npm 包或额外进程。

## 凭据要求

按上游公开说明不需要 API Key、账号、Cookie 或 Bearer Token。`gateway.yaml` 未配置任何认证头，也不需要环境变量占位。若上游以后调整访问策略，应以实际网关返回的授权错误为准。

## 未实测与限制

- 未在真实 ASG 网关上完成端到端实测，也未实际调用线上 `search_flights` 验证响应内容。
- 提供的材料只有 README 节选，未包含 `search_flights` 的完整入参和出参 Schema。实现按 `origin`、`destination`、`departure_date`、`return_date`、`adults` 传递查询，并原样保留上游数据；上线前应以线上工具 Schema 核对字段，如不一致只需调整 `tripArgs()`。
- `flight` 地址编码的是查询条件，不是上游某个具体报价的唯一 ID，因此同一地址每次解析都会重新获取实时结果。
- 酒店、景点、eSIM、地点解析、报价详情与预订链接工具未在本适配器中暴露；材料未给出这些工具可核验的完整参数与对象 ID 结构。
- 仅调用只读查询工具，不执行任何写操作；搜索解析失败或上游报错会作为失败返回，不会伪造航班对象或占位数据。
