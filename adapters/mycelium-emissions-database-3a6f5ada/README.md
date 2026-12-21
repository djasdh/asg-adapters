# Mycelium 排放数据库适配器

适配器 ID：`mycelium-emissions-database-3a6f5ada`

## 上游与地址

- 上游：Mycelium Emissions Database MCP Server，仓库 `MyceliumNetwork/mcp-server`。
- 地址：`https://mycelium.global/mcp/server`，传输方式为 Streamable HTTP。
- 网关通过三个原生工具工作：`search-entities`、`get-entity-profile`、`get-emission-figures`。
- 上游公开说明称无需认证，采用按 IP 的匿名速率限制。

## 凭据要求

- 网关配置不需要 API Key、OAuth 或额外请求头。
- 若未来上游改为一需要认证，才会涉及凭据；当前材料未提供任何凭据，适配器也未配置。
- 不要把真实密钥写入 `gateway.yaml`；如需认证，仅使用 `env:变量名` 占位。

## 业务对象

- `company=<entity>`：调用 `get-entity-profile`，返回公司档案原始数据。`entity` 为公司 slug 或 Mycelium 公共 ID GUID。
- `emission=<entity>:<YYYY>`：调用 `get-emission-figures`，返回该公司该年度的完整排放清单，并附带可解析的 `company` 关联引用。
- `database=query=<关键词>`：调用 `search-entities`，把结果转换为 `company` 引用集合。可用参数：
  - `country`：ISO 3166-1 alpha-3，例如 `GBR`、`DEU`；
  - `limit`：1 到 25，对应上游单次返回数量，不提供偏移分页。

对象地址示例仅用于说明合法格式，不代表已核实存在的具体公司或报告年度。实际使用时应先通过搜索得到真实 slug，或直接使用已知的合法 GUID；不要凭空构造业务 ID。

## 搜索

提供 `gateway.search:mycelium-emissions-database-3a6f5ada` 搜索能力，按公司名称调用 `search-entities`。每条结果返回一个 `company` 引用和该条记录的 JSON 文本，原文换行会保留在 JSON 字符串中，因此结果仍为单行。

## 部署

1. 将三个文件按平台要求部署：`asg-extension.json`、`index.mjs`、`gateway.yaml`。
2. 网关配置为三个独立的 HTTP MCP 源，每个源绑定一个原生工具，并全部加入扩展的 `mcp_sources`。
3. `index.mjs` 为单文件 ESM，只通过 `ctx.mcp.call` 调用上游，不执行任何写操作。
4. 适配器只读；调用方取消搜索时会透传 `signal`。

## 未实测与假设

- 本次未对上游进行在线调用，未实测匿名访问是否在当前网络成功、速率限制阈值及实际延迟。
- 上游文档未给出完整 JSON Schema。代码从 `structuredContent` 读取结果；若只有文本，则尝试解析 JSON，解析失败时以 `{ text }` 原样保留。
- 搜索结果提取兼容若干常见列表字段，但构建引用时依赖文档所述的每条记录含 `slug`。若实际响应使用其他字段名，搜索与 `database` 对象会明确报错，而不会伪造引用。
- 公司档案和年度排放对象不对字段做二次裁剪或重命名，避免误读上游数据。
- 错误消息含 `not found`、`no company/entity/match` 或 `unknown company/entity` 时，会标记为 `OBJECT_NOT_FOUND`；该识别属于尽力而为，未逐一验证上游错误文本。
- 配置中只使用公开 URL，没有包含任何实际凭据。
