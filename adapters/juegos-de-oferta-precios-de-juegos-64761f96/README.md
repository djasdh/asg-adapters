# Juegos de Oferta 游戏价格适配器

## 上游与身份

- 适配器 ID：`juegos-de-oferta-precios-de-juegos-64761f96`
- 上游：`com.juegosdeoferta/precios`（Juegos de Oferta: precios de juegos）
- 上游仓库：`devallibus/juegosdeoferta-mcp`，材料版本 `1.0.1`
- MCP 地址：`https://juegosdeoferta.com/mcp`（Streamable HTTP、无状态、只读）
- 适配器只通过 `ctx.mcp.call` 调用 `search_games`、`get_game_prices`、`get_store_info`，不执行任何写操作。

## 可寻址对象

- `juegos-de-oferta-precios-de-juegos-64761f96@game=hades`：游戏。`resolve` 调用 `get_game_prices`，返回游戏元数据及西班牙市场最佳报价摘要。
- `juegos-de-oferta-precios-de-juegos-64761f96@price=es:hades`：某游戏在某市场的价格比较。调用 `get_game_prices`，返回按上游最终价格排序的完整报价列表、最佳报价币种等。市场代码覆盖 `es` 和 18 个拉美市场，默认示例为 `es`。
- `juegos-de-oferta-precios-de-juegos-64761f96@store=steam`：门店信任与政策信息。调用 `get_store_info`，使用西班牙市场。

`price` 对象会链接到对应 `game`，并在最佳报价包含可识别的门店标识时链接到 `store`；`game` 对象链接到其西班牙市场 `price`。

## 搜索

提供 `gateway.search:juegos-de-oferta-precios-de-juegos-64761f96`，底层调用 `search_games`，查询西班牙市场的游戏标题，返回 `game` 引用。搜索结果文本为单行“标题 — 价格（如有）”。

## 部署

`gateway.yaml` 为三个上游原生工具各绑定一个独立的 `mcp` 实例，均使用远端 HTTP 地址 `https://juegosdeoferta.com/mcp` 和 30 秒超时；扩展键为适配器 ID。无需安装 npm 包，也无需配置传输命令。

## 凭据

上游当前公开说明为无需 API Key、OAuth 或 Cookie，因此 `gateway.yaml` 未配置任何密钥或 `env:` 占位。若上游未来要求认证，适配器会将 401/403 或认证相关错误映射为 `OBJECT_AUTH_REQUIRED`，届时需在网关层补充认证配置。

## 未实测与注意事项

- 本适配器未在真实网关中完成端到端联网实测；上游公开材料只给出工具名称与说明，未提供完整 MCP 入参/出参 Schema。实现依据 README 中工具说明及 REST 参数对应关系编写，并对常见的 `structuredContent`、文本 JSON、`offers`/`results`/`games` 包装结构做了解析；部署前应以真实 MCP 响应核对字段。
- 门店示例 `steam` 使用常见门店标识作为格式示例，提供的节选未列出实际门店 slug；应以 `get_store_info` 的真实返回和上游实际接受的门店标识为准。
- 上游说明的 MCP 限流为每 IP 每分钟 300 次，超限返回 HTTP 429 和 `Retry-After`；适配器不进行重试或缓存。
- 由于只采用文档可确认的公开工具与参数，未额外暴露 `list_deals`、`list_free_games` 等未形成稳定独立对象标识的能力。
