# Startup Funding Tracker 适配器

- 适配器 ID：`startup-funding-tracker-8fd604ba`
- 上游平台：Startup Funding Tracker（`io.github.fosbu/startupfundingtracker-mcp`）
- 上游地址：`https://startupfundingtracker.com/api/mcp`
- 上游类型：MCP Streamable HTTP，服务版本 `1.0.0`
- 数据域：美国 SEC Form D 初创融资、公司网站、LinkedIn、管理层及每日新申报

## 凭据要求

上游要求 Bearer API Key。先在上游注册并生成密钥：`https://startupfundingtracker.com/account/api`。适配器不内置任何凭据。

网关使用环境变量 `STARTUP_FUNDING_TRACKER_AUTHORIZATION`，其值必须是完整请求头值，格式为 `Bearer sft_live_...`，而不仅是裸密钥。该配置只使用 `env:` 占位，不包含实际密钥。

需要有效凭据才能读取数据，因此本适配器没有无凭据可成功读取的示例。凭据无效或缺失时，读取会返回 `OBJECT_AUTH_REQUIRED` 或搜索失败信息。上游文档说明免费账户有月度调用额度，实际额度以上游账户为准。

## 部署

`gateway.yaml` 将三个只读原生工具分别绑定为独立 MCP 实例，全部使用远端 Streamable HTTP：

- `search_funded_companies`：关键词搜索融资公司
- `get_company_profile`：按 slug 读取公司完整档案
- `get_daily_filings`：读取最新交易日或指定日期的 Form D 新申报

没有调用任何写操作。上游还提供人物搜索与人物档案工具，但材料未给出可冷启动使用的人物 ID 示例或稳定定位规则，因此未暴露独立 `profile` 地址；公司档案中的管理层和 Form D 发行信息保留在公司对象的 `data` 中。材料也未提供可按单个申报编号读取的工具或可用编号，因此不声明独立的 `form` 对象，而以 `daily_filings` 集合承载每日申报动态。

## 对象与搜索

- `startup-funding-tracker-8fd604ba@company=<company-slug>`：读取公司档案。示例 `ansa-biotechnologies` 来自上游 README 的查询示例。
- `startup-funding-tracker-8fd604ba@daily_filings=latest`：读取上游最新交易日的申报集合。也可用 `YYYY-MM-DD` 指定日期；集合中的 `items` 是指向上游返回了有效公司 slug 的 `company` 引用。有明确页面日期时，顶层 `links.prev` 与 `links.next` 指向相邻自然日。无公司 slug 的申报行不会生成不可解析的引用。
- 搜索入口 `gateway.search:startup-funding-tracker-8fd604ba`：调用 `search_funded_companies`，只返回带有效公司 slug 的 `company` 引用；结果文本为单行，取自上游返回的公司名称、行业、地区和摘要等字段。

## 未实测与假设

本适配器依据提供的注册信息、README、包信息和工具说明编写，未使用真实 API Key 联网实测，也没有验证具体响应字段名和额度。

实现做了必要的容错解析：兼容 `structuredContent` 或 JSON 文本，并从 `companies`、`results`、`items`、`filings`、`data` 等常见数组键提取记录；只在上游确实返回合法公司 slug 时生成引用。工具参数名按上游说明推断为 `get_company_profile({slug})`、`search_funded_companies({keyword})`、`get_daily_filings({date?})`；材料节选未附完整输入 Schema，若线上实际参数名或返回层级不同，需要按真实 Schema 调整绑定参数和字段读取。
