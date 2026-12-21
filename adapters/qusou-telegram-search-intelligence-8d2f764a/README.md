# QuSou Telegram 频道与趋势情报适配器

- 适配器 ID：`qusou-telegram-search-intelligence-8d2f764a`
- 上游 MCP：QuSou Telegram Search & Intelligence（`app.qusou/telegram-search`，上游版本 2.2.0）
- 上游地址：`https://qusou.app/mcp`（Streamable HTTP，免注册；文档说明每 IP 每日 100 次免费调用，`list_topics_and_categories` 永久免费，超额可走开发者预付或 x402 微支付）
- 仓库：`wygogogo19/awesome-telegram-chinese-channels`

## 平台与身份

平台是 Telegram（公开频道/群组与公开消息索引）；适配器身份是本文件对应的 ASG 扩展 ID。上游是独立的只读 MCP 服务，适配器不持有其账号或密钥。

## 提供对象与能力

- `channel=<username>`：调用上游 `search_telegram_channels` 检索并用公开用户名精确匹配，返回频道档案对象。示例 `channel=QuSouTools` 来自上游仓库公开文档中的官方频道。
- `trend=<keyword>`：调用上游 `get_keyword_trends` 读取关键词趋势，原样透传上游结果。
- 搜索能力：`gateway.search:qusou-telegram-search-intelligence-8d2f764a`，将查询映射为公开频道搜索，并输出可被本适配器 `resolve` 解析的 `channel` 引用。所有结果压缩为单行文本。

仅绑定两个只读工具：`search_telegram_channels` 与 `get_keyword_trends`，不调用任何写操作。

## 未提供的内容

未声明 `post` 对象。节选材料没有给出帖子 ID 的稳定格式，也没有可验证的按 ID 读取单个帖子的工具参数，因此不猜测接口、不伪造帖子地址。类似地，上游其余工具（摘要、风险、线索、扩散追踪等）未在节选中提供参数与返回 Schema，暂未接入。

## 部署

1. 将 `index.mjs` 与 `asg-extension.json` 交给 ASG 0.6.2 宿主加载，`entry` 为 `index.mjs`。
2. 将 `gateway.yaml` 片段合并到网关配置；为扩展注册 `qusou_search_telegram_channels` 和 `qusou_get_keyword_trends` 两个 MCP 源。上游无需凭据，无需配置密钥环境变量。
3. 如需通过网关发起搜索，确认网关已启用该扩展的 `search` 提供能力。

## 凭据与网络条件

上游地址公开且无 API Key 要求，但依赖服务器能访问 `https://qusou.app/mcp`。文档中的每日 100 次免费额度按 IP 统计；超出后上游可能返回错误，本适配器会将工具错误作为读取失败抛出，不会把错误对象包装为业务数据。

## 未实测说明

本适配器按任务给出的文档与工具名编写，尚未实际联网调用上游验证：

- 节选未附带工具的输入/输出 JSON Schema；实现中使用了工具名及常见参数假定（`search_telegram_channels` 的 `query`、`limit`，`get_keyword_trends` 的 `keyword`），字段名若与线上实际 Schema 不一致需要调整。
- 频道解析依赖上游返回结果中包含可识别的 `username`（或可解析的 `t.me` 链接）。
- `trend=AI` 仅验证为合法地址格式，实际是否有该关键词数据取决于上游索引。
- 上游响应可能是 `structuredContent` 或 JSON 文本，代码对两者都做了兼容，但真实返回结构未实测。
