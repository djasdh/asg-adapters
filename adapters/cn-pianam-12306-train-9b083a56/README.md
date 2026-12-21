# cn-pianam-12306-train-9b083a56 · 12306 火车票余票适配器

依据 `boy-373/12306-train-mcp` 公开仓库证据整理。只读查询中国铁路 12306 余票，不提供购票。

## 业务对象与能力

- 对象 `ticket`：指定出发站、到达站、日期和车次的余票记录。
- 搜索：一次查询返回车次候选列表；候选 `ref` 可直接用于 `ticket` 对象读取。
- 不对外暴露站名搜索工具，也不把上游工具逐个映射成业务能力；站名采用中文城市名或车站名，多站城市建议使用精确车站名。

## 业务输入

- 搜索输入为单行查询文本：`出发站 到达站 [YYYY-MM-DD]`。日期省略时，上游默认明天。
  示例：`北京南 上海虹桥`、`上海虹桥 北京南`。
- 对象地址：`ticket=<出发站>,<到达站>,<日期>,<车次>`。
  完整引用示例：`cn-pianam-12306-train-9b083a56@ticket=北京南,上海虹桥,next,G1`。
  `<日期>` 可为 `YYYY-MM-DD`，也可为 `next`（表示上游默认明天）。
- 出发站/到达站使用中文站名或城市名。上游码表对多站城市可能按名称前缀取主站；需要特定车站时请传精确站名。
- `车次` 是 12306 车次号，例如 `G1`；适配器在上游返回列表中按车次号精确匹配，不会把第一条候选当指定车次。

## 业务输出

- 搜索成功：
  `{ ok: true, latencyMs, results: [{ ref, text }] }`
  每个 `ref` 是可直接解析的 `ticket` 完整引用，每个 `text` 是单行车次摘要。
- 搜索失败：
  `{ ok: false, latencyMs, error: { kind: "api", message: "失败原因" } }`
- 对象读取成功返回：
  `{ type: "ticket", data: { 日期, 出发, 到达, 车次, 出发站, 到达站, 出发时间, 到达时间, 历时, 余票 } }`
  `余票` 为对象，键是席别，值是上游返回的余票描述（如 `"有票"`、`"5张"`），无票席别可能不出现。
- 错误：地址格式错误抛 `OBJECT_INVALID_REF`；未匹配到指定车次抛 `OBJECT_NOT_FOUND`；上游错误抛 `UPSTREAM_ERROR`。

## 上游工具与转换

- 上游只读工具：`query_train_tickets(from_city, to_city, date)`。
  `from_city`、`to_city` 为中文站名；`date` 为 `YYYY-MM-DD` 或空字符串，空字符串由上游默认明天。
- `gateway.yaml` 把该原生工具绑定为私有实例 `ticket_query`，`index.mjs` 只通过 `ctx.mcp.call("ticket_query", ...)` 调用。
- 上游另有 `search_station(keyword)` 工具，仅用于按关键词搜索中文站名；本适配器不将它作为业务对象或搜索能力返回，站名解析交给 `query_train_tickets` 内部码表完成。
- 搜索转换：解析查询文本的前两段为出发站/到达站，第三段可选日期；调用一次 `query_train_tickets`；把返回的 `车次` 数组转换为候选列表；候选引用使用上游返回的规范出发/到达站和实际日期，不预取详情。
- 对象读取转换：解析 `ticket=...` 地址；`next` 转为空日期；调用一次 `query_train_tickets`；在 `data.车次` 中按 `车次` 精确匹配；匹配成功后返回该条记录；不依赖之前的搜索、工具列表、会话或对话。
- 上游响应可能是 `structuredContent`，也可能是文本内容中的 JSON；适配器统一解析并检查 `error`、`isError` 和 `车次` 数组。上游工具错误不会被伪装成 `ticket` 对象。

## 部署与凭据

- 部署方式：使用随包 `gateway.yaml`，上游传输为 Streamable HTTP，地址为 `https://mcp.pianam.cn/train-mcp/mcp`；无需本地 npm 包或本地 Python 自托管。
- 网关需要能访问该 HTTPS 地址；实例 `ticket_query` 为 `adapter_only`，并加入 `extensions.cn-pianam-12306-train-9b083a56.mcp_sources`。
- 凭据要求：上游公开端点无需 API Key、Cookie 或登录；本包不包含任何实际凭据。
- 公共端点可能存在请求频率限制，具体配额与可用性以上游服务为准。

## 未实测说明

- 本扩展包依据提供的上游仓库 README、server.json、train_mcp_server.py 和工具签名实现，未在联网环境实际调用公共端点。
- 对象示例依赖查询日存在车次 `G1` 且 `北京南`、`上海虹桥` 在 12306 码表中；示例可读性未实测。若指定车次不存在，返回 `OBJECT_NOT_FOUND`；站名无法识别、日期格式错误或超出预售期时，上游返回错误，搜索返回失败、对象读取抛错。
