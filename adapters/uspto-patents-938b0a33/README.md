# USPTO Patents 适配器

- 上游平台：USPTO / PatentsView（仓库 `guptaprakhariitr/uspto-patents-mcp`，上游版本 0.2.1）
- 适配器 ID：`uspto-patents-938b0a33`
- 上游地址：`https://uspto-patents-mcp.atlasword.workers.dev/mcp`（Streamable HTTP MCP）
- 适配器版本：`0.1.0`

## 能力与地址

适配器只读调用上游的专利检索、单件专利读取、受让人组合和引用图工具，不调用周报订阅或任何写操作。

- `uspto-patents-938b0a33@patent=11000000`
  读取单件美国专利完整记录。对应上游 `uspto_read_patent`。
- `uspto-patents-938b0a33@portfolio=Microsoft Technology Licensing, LLC`
  读取该受让人名下的专利数组，固定请求上游上限 5000 条。对应 `uspto_assignee_portfolio`。
- `uspto-patents-938b0a33@citation=11000000:backward:1`
  读取该专利的引用关系图；`direction` 可为 `backward`、`forward`、`both`，`depth` 为 `1` 或 `2`，也可省略方向和深度（默认 `backward:1`）。对应 `uspto_citation_graph`。
- 搜索入口 `gateway.search:uspto-patents-938b0a33`
  按自由文本检索美国授权专利，返回可寻址的 `patent` 引用。对应 `uspto_patent_search`，单次最多向上游请求 100 条。

## 凭据要求

- 检索、专利读取和受让人组合在交付的 `gateway.yaml` 中不附带 `Authorization`，使用上游文档所述的匿名免费额度（每 IP 每月 100 次）。额度耗尽或上游限流时会返回错误。
- 引用图在上游被标记为 premium，交付配置为该源单独附加 `Authorization: Bearer <USPTO_PATENTS_API_KEY>`。需要在网关环境中设置 `USPTO_PATENTS_API_KEY`，值为上游 Team/Pro 等可用密钥；未设置或权限不足时，引用对象会以 `OBJECT_AUTH_REQUIRED` 失败，检索入口会在错误信息中说明鉴权或套餐问题。
- 文件中不包含任何实际密钥；不要把密钥写入 `gateway.yaml`、`index.mjs` 或本说明。
- 上游的 `uspto_subscribe_grants` 属于订阅/Team+ 能力且会产生外部推送，本适配器未暴露。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 扩展目录，并把 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置。`index.mjs` 无第三方依赖；上游是远端 HTTP MCP，不需要本地启动服务或 `npx`。如需引用图，先为网关进程设置 `USPTO_PATENTS_API_KEY`。

## 解析与未实测说明

- 本交付未联网实测上游。示例 `11000000` 取自上游工具 Schema，受让人示例取自上游 Schema；它们只表示地址格式，不保证特定时间点的返回内容或数据存在性。
- 实现按上游实现证据解析 `patents` 数组、`patent_number`/`patent_id` 等专利号字段，以及引用图的 `nodes`/`edges` 数组。若上游实际响应字段发生变化，实现会返回错误而不是伪造引用。
- 受让人组合受上游 5000 条上限约束；引用图深度受上游最大 2 层约束。这些限制已封装在实现内。
