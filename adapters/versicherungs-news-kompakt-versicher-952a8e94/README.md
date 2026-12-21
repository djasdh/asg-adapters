# Versicherungs News Kompakt – Versicherer-Datenbank 适配器

## 身份与上游

- 适配器 ID：`versicherungs-news-kompakt-versicher-952a8e94`，与上游平台身份分开。
- 上游：`de.versicherungs-news-kompakt/versicherer-datenbank`，显示名称为“Versicherungs News Kompakt – Versicherer-Datenbank”。
- 远端 MCP 地址：`https://mcp.versicherungs-news-kompakt.de/mcp`，使用 Streamable HTTP、无状态、只读。
- 上游说明中列出的工具包括 `vnk_versicherer_suche`、`vnk_versicherer`、`vnk_ranking`、`vnk_gesellschaft_suche`、`vnk_gesellschaft`、`vnk_zeitreihe` 等；本适配器只使用材料中给出了输入 Schema 的 `vnk_versicherer_suche`。

## 对象与搜索

- 对象 `versicherer` 表示保险集团概览，引用格式为 `versicherungs-news-kompakt-versicher-952a8e94@versicherer=<URL 编码的集团名称>`，例如 `...@versicherer=Allianz`。
- `resolve` 会直接用引用中的名称冷启动调用 `vnk_versicherer_suche`，并要求上游结果的规范化名称与引用完全一致；不依赖之前的搜索或会话。
- 搜索入口 `gateway.search:versicherungs-news-kompakt-versicher-952a8e94` 调用 `vnk_versicherer_suche`，按名称、品牌或总部所在地搜索，结果中的 `ref` 可交给 `resolve`。
- 返回的是上游搜索工具的 Kurzprofil：集团 ID、名称、总部、法律形式、业务领域、年度、保费、增长、客户数及详情页地址。数据保持上游口径，缺失值不推算。

## 凭据与部署

- 上游无需登录，也不需要 API Key、Cookie 或其他凭据；本适配器未配置任何密钥。
- 部署时使用 `gateway.yaml` 中的远端 HTTP MCP 源，不需要本地 npm 进程或额外依赖。
- 网关需要能够访问 `https://mcp.versicherungs-news-kompakt.de/mcp`，并为单次调用预留最长 30 秒。

## 未实测与限制

- 本次未联网实测上游；返回值解析依据材料中的 `kurzprofil` 字段和 JSON 响应说明，并兼容 `structuredContent` 与文本 JSON。
- 材料没有给出 `vnk_versicherer` 详情工具、榜单、市场数据、时间序列及约 540 家单体公司的完整输入 Schema，因此未猜测这些接口，也未把它们包装成对象。
- 当前仅提供集团级概览，不提供 `vnk_versicherer` 的完整 Steckbrief，也不提供 `vnk_gesellschaft` 的单体公司 BaFin 指标。
- 引用以集团名称为键；上游改名可能导致旧引用无法解析。上游对数据有约 10 分钟缓存，短期内可能看到旧数据。
