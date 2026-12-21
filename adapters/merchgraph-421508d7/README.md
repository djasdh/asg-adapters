# Merchgraph 适配器（merchgraph-421508d7）

## 上游

- 项目：`marleyhereicome-cpu/kh-merch-graph`，MCP 注册名 `io.github.marleyhereicome-cpu/merchgraph`。
- 采纳的上游修订：`fc29e6d8f795ed0b91069d52d83b6d7faa583db1`，上游包版本 `1.0.1`。
- 主 MCP 地址：`https://mcp.merchgraph.app/mcp`，Streamable HTTP。
- 备用地址：`https://kh-merch-graph.fandex.workers.dev/mcp`；当前配置使用主地址。
- 这是一个有来源标注的动漫与游戏周边目录，目前实际收录以 Kingdom Hearts 为主，不是实时在售库存搜索引擎。

## 凭据与部署

- 上游公开说明该远程 MCP 端点不需要 API Key 或其他认证，因此 `gateway.yaml` 中没有认证头，也不需要环境变量。
- 将 `gateway.yaml` 的 `search.sources` 与 `extensions.merchgraph-421508d7` 合并到现有网关配置，并部署 `asg-extension.json`、`index.mjs`、`gateway.yaml`。
- 两个原生工具分别绑定为 `merchgraph_resolve_listing` 与 `merchgraph_estimate_landed_cost`，仅由适配器内部调用。
- 适配器只读，不绑定或调用 `report_correction` 写工具。

## 对象与调用

### listing

- 地址格式：`merchgraph-421508d7@listing=<URL 编码的商品标题>`。
- 解析时解码标题，调用上游 `resolve_listing({ title })`，原样返回上游数据。
- 示例标题来自上游 README 的 Mercari 用例：`一番くじ KINGDOM HEARTS -25th Anniversary- A賞 ソラ スタチュー 開封済み`。
- 该对象表达对用户提供的标题的解析结果，不表示适配器抓取了交易平台，也不表示对应商品仍在售。

### price

- 地址格式：`merchgraph-421508d7@price=<日元价格>/<重量克>/<两位国家代码>`。
- 解析时调用上游 `estimate_landed_cost({ price_jpy, weight_g, dest_country })`，原样返回各路线估算。
- 示例 `8000/400/US` 与上游 README 的到手成本示例一致，不依赖登录或先前调用。

## 未覆盖与未实测

- 未提供 `search` 能力：上游 `discover` 可用于按 IP、角色、预算和用途浏览目录，但现有材料没有给出其完整输出 Schema，无法可靠地把结果转换为可解析的 SKU 引用或搜索行，因此没有臆造搜索实现。
- 未声明 SKU、角色、游戏、发售、库存等对象：现有材料没有给出可直接冷启动使用的真实 SKU ID 或稳定的独立地址格式。
- `resolve_listing` 只传入文档明确围绕的 `title` 字段；描述、价格等可选输入是否存在及其 Schema 未在材料中确认，因此未暴露。
- 未在真实网关上执行端到端实测，也未在本次编写时查询实时 `tools/list` 或调用上游。若上游后续收紧输入 Schema、要求额外字段或返回结构变化，应以实时 Schema 和响应为准调整实现。
- 上游返回的匹配、品相解释、风险标记和成本估算仅供信息参考；适配器不对真伪或交易结果作保证。
