# ScoreLook 美国真皮气候与价格适配器

适配器 ID：`scorelook-us-real-leather-makeup-0c6b3ed9`

## 上游与地址

上游为 ScoreLook US 的 **ScoreLook US — Real Leather & Makeup MCP**，仓库为 `drakkB/scorelook-style-mcp`，文档版本 1.7.0，证据对应修订 `1d1457cffc4c9e1179daef705f656ca04111aa43`。上游提供免费的只读 Streamable HTTP MCP 端点：

- MCP 地址：`https://scorelook.style/mcp`
- 项目说明：`https://scorelook.style/mcp-server`

本适配器使用其中两个只读工具：

- `get_us_state_leather_climate`：读取美国州级 NOAA 1991–2020 真皮与绒面革穿着气候日历，以及官方服装销售税规则。
- `get_us_leather_price_drops`：读取 ScoreLook 记录到的美国真皮商品公开降价条目，以及五年每次穿着成本排名。

## 对象与地址

- `scorelook-us-real-leather-makeup-0c6b3ed9@climate=CA`
  按两位美国州代码读取该州气候与服装税数据。示例 `CA` 代表加利福尼亚州。解析时会把州代码传给上游气候工具，并从响应中定位对应州的数据。
- `scorelook-us-real-leather-makeup-0c6b3ed9@price=0`
  读取上游降价列表中的单个条目。`0` 是零基索引，表示当前上游返回列表的第一条。索引不是永久商品 ID，列表变化后同一索引可能指向不同条目。

两个对象均可直接冷启动读取，不依赖先前的搜索、会话或工具列表。

## 搜索

扩展提供 `gateway.search:scorelook-us-real-leather-makeup-0c6b3ed9`。查询中包含美国州名或州代码时，会读取该州气候对象；同时会根据剩余关键词在上游降价条目中做大小写不敏感的文本匹配。查询仅包含州名或州代码时只返回对应气候对象。搜索次数受 `recallLimit` 限制，结果中的引用均可由 `resolve` 直接解析。

## 部署与凭据

`gateway.yaml` 已为每个原生工具分别绑定一个实例，均使用远端 HTTP 传输，不需要本地包或启动命令。部署环境只需能够访问 `https://scorelook.style/mcp`。

根据上游 README，该端点不需要 API Key、Cookie 或登录。适配器未添加任何认证头，也不需要配置密钥。

## 未实测情况

本适配器依据节选文档和工具描述编写，未在真实网络环境中调用上游，因此以下内容尚未实测：

- 未验证 `tools/list` 返回的精确输入 Schema。实现假定 `get_us_state_leather_climate` 接受 `{ "state": "CA" }` 形式的两位州代码参数，并假定 `get_us_leather_price_drops` 可在无参数时返回列表。
- 未验证两个工具的实际响应字段名。实现会优先读取 MCP 的结构化内容，否则解析文本内容中的 JSON，并在常见列表字段中查找州数据或降价条目；若线上结构不同，需要按真实响应调整解析逻辑。
- 未验证示例 `climate=CA` 与 `price=0` 在编写时是否均有数据。`price=0` 仅表示列表第一项，不保证上游当前一定存在降价条目。
- 未验证搜索关键词与上游降价条目的匹配效果；匹配基于条目 JSON 文本包含关系，不代表上游提供全文检索能力。
