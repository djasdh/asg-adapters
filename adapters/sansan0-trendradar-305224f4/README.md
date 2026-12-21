# TrendRadar 单源适配器

适配器 ID：`sansan0-trendradar-305224f4`。上游为 `sansan0/TrendRadar`（修订 `93c400e791d70cade2d1be46f4f9aace9e6efac2`，项目版本 `6.13.0`），本适配器只调用其只读 MCP 数据工具，不执行抓取、推送、配置修改或通知发送。

## 可寻址对象

- `news`：单条热点新闻。地址格式：
  - `sansan0-trendradar-305224f4@news=latest:1`：最新新闻列表第 1 条。
  - `sansan0-trendradar-305224f4@news=date:2026-12-20:1`：指定日期新闻第 1 条。
  - `sansan0-trendradar-305224f4@news=search:<关键词的 base64url>:1`：搜索结果第 1 条；一般由搜索入口返回，无需手工拼接。
- `trend`：热点话题。地址格式：
  - `sansan0-trendradar-305224f4@trend=current:1`
  - `sansan0-trendradar-305224f4@trend=daily:1`
  - `sansan0-trendradar-305224f4@trend=weekly:1`
  - `sansan0-trendradar-305224f4@trend=monthly:1`

序号从 1 开始，表示上游对应列表中的位置。列表更新后，同一序号可能指向不同内容；`date` 地址在历史数据不变时相对稳定。适配器会按地址重新调用上游，不依赖之前的搜索、会话或工具列表。

## 搜索入口

搜索入口 `gateway.search:sansan0-trendradar-305224f4` 调用上游 `search_news`，返回新闻引用和单行文本。引用可再次通过 `resolve` 冷启动读取。搜索范围、可检索日期和排序由上游 TrendRadar 已抓取的数据决定。

## 上游地址与部署

上游不是公共托管服务，未使用远端 HTTP 地址。网关通过 stdio 启动本机已安装的 TrendRadar MCP 命令：

```bash
# 按上游文档准备 Python 3.12 环境并安装 6.13.0
uv tool install trendradar==6.13.0
# 确认命令存在
trendradar-mcp --help
```

部署前需满足：

1. `trendradar-mcp` 位于网关进程的 `PATH` 中。
2. 网关启动 MCP 子进程时的工作目录包含已配置的 TrendRadar `config/config.yaml`，并已按上游文档启用所需平台、RSS 或数据源。
3. 上游已至少抓取过一次数据，存在可读取的新闻、日期和热点缓存。首次部署或空数据时，新闻和热点查询可能返回空结果。

`gateway.yaml` 为四个只读工具分别绑定一个独立实例，并全部放入 `mcp_sources`。

## 凭据要求

适配器本身不要求任何凭据，也未在配置中写入密钥。TrendRadar 抓取公开热榜通常不需要账号；若上游配置启用了需要密钥的 AI 分析、翻译或通知能力，应在 TrendRadar 自身的 `.env` 或配置中提供，本适配器不会调用这些写操作或通知工具。使用自建或需要登录的数据源时，登录状态由上游配置文件维护。

## 解析与未实测情况

- 当前环境未连接真实 TrendRadar MCP，未进行联网实测；工具名及参数依据 TrendRadar 6.13.0 的 MCP 文档，实际可用性取决于所部署实例的版本和配置。
- 响应优先读取 `structuredContent`，也支持 `content` 中的 JSON 文本。
- 对纯文本响应仅作保守解析：优先提取 Markdown 链接，其次提取编号或项目符号行。若上游版本输出其他格式，可能无法提取条目并返回错误；上线前应以实际实例响应进行验证。
- 搜索结果是上游数据的实时映射，不代表对本适配器返回内容真实性的额外背书。
