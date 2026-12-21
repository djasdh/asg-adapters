# TrendRadar 热点新闻适配器

适配器 ID：`jzoooooon-trendradar-d2744833`

## 上游

- 上游项目：`Jzoooooon/TrendRadar`
- 固定提交：`c518e04eadaea53b45be49c5cf2e2e6eb8e79bce`
- 上游 MCP 包：`trendradar-mcp`，版本 `1.0.3`，Python 要求 `>=3.10`
- 启动入口：Python 控制台脚本 `trendradar`（`mcp_server.server:run_server`）
- 数据来源：TrendRadar 抓取并落盘的新闻数据；README 说明其抓取使用 newsnow API

本适配器只读调用上游 MCP 工具，不执行抓取以外的写操作，也不会发送任何通知。

## 可寻址对象

- `jzoooooon-trendradar-d2744833@news=<YYYY-MM-DD>:<平台ID>:<排名>`
  - 单条热点新闻，例如 `jzoooooon-trendradar-d2744833@news=2025-12-21:toutiao:1`
  - 按日期读取当天新闻后，以平台 ID 和榜单排名定位；返回标题、链接、平台、排名、日期，并关联当天新闻列表。
- `jzoooooon-trendradar-d2744833@headlines=latest`
  - 最新一批热点新闻列表。
- `jzoooooon-trendradar-d2744833@headlines=<YYYY-MM-DD>`
  - 指定日期的热点新闻列表，例如 `jzoooooon-trendradar-d2744833@headlines=2025-12-21`
  - 列表条目引用 `news` 对象；日期不存在或当天没有数据时返回 `OBJECT_NOT_FOUND`。

地址中的平台 ID 使用上游新闻记录中的平台标识，例如 `toutiao`。如果上游配置或数据源使用其他平台 ID，应使用对应 ID。

## 搜索

提供搜索能力，引擎 ID 为 `gateway.search:jzoooooon-trendradar-d2744833`。

- 关键词通过上游 `search_news` 工具查询。
- 返回结果中的 `ref` 可直接交给对象解析器读取单条新闻。
- 搜索文本为单行，包含标题、平台、排名、日期和可用的链接。
- 未提供空查询、无结果或上游错误时，会返回明确的失败或空结果；不会伪造新闻。

## 部署与运行条件

1. 准备 TrendRadar 运行环境，建议直接克隆上游仓库并检出固定提交。
2. 先按 TrendRadar 官方文档完成配置并至少成功抓取一次，使项目目录中存在 `config/config.yaml` 和 `output/news` 下的新闻数据库。MCP 工具读取的是本地已抓取的数据，不会自行返回实时公开网页。
3. 网关所在环境需要安装 `uv`/`uvx`，并能访问 GitHub 下载固定提交；网关进程的工作目录应为已配置并已有数据的 TrendRadar 项目根目录，以便上游 MCP 找到配置和 `output` 数据。
4. `gateway.yaml` 为每个原生工具分别绑定一个 MCP 实例：`get_latest_news`、`get_news_by_date`、`search_news`。
5. 限流或上游更新导致工具不可用时，应检查 TrendRadar 日志与本地数据，而不是把工具错误当作新闻数据。

## 凭据要求

- 读取本适配器暴露的对象和搜索能力不需要向 MCP 调用传入凭据，也不需要 LLM API Key。
- TrendRadar 抓取阶段可能需要网络、代理或平台配置；通知阶段可能涉及邮件 SMTP、钉钉、飞书、Slack 等 Webhook 或账号密钥，这些仅属于上游抓取/推送配置，本适配器不使用，也不读取。
- 仓库和配置中不包含任何实际凭据；如使用通知或代理，请由部署者通过环境变量或本地配置自行提供。

## 未实测说明

- 本适配器未连接真实部署的 TrendRadar 数据进行端到端实测，原因是材料中没有可用的本地新闻数据库、网关运行环境或公开免凭据实例。
- 上游工具名称与参数按 `trendradar-mcp 1.0.3` 的 MCP 能力实现：`get_latest_news`、`get_news_by_date`、`search_news`，并传入 `limit`、`date`、`keyword`、`include_url`。如果部署的版本修改了参数或返回结构，需要按实际日志调整。
- 响应解析支持 MCP `structuredContent`、JSON 文本以及包含 JSON 对象的文本；如果上游某版本只返回 Markdown 报表而非 JSON，本适配器会明确报错，不会解析出虚假对象。
- 新闻列表最多读取 50 条；单条新闻解析时按日期读取最多 100 条进行定位。未实现跨页翻页，因为上游工具没有提供可验证的游标或稳定分页协议。
- `latest` 与缺省日期使用东八区日期作为查询回退值；实际列表日期优先采用上游记录中的日期。
- 示例地址只表示可用的地址格式，不保证该示例日期在部署环境中一定存在数据；实际可读性取决于 TrendRadar 是否已抓取该日期或该关键词对应的新闻。
