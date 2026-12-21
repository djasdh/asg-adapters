# Google Scholar 适配器

## 上游

- 上游服务：`io.github.johnisanerd/google-scholar`（AlphaOSINT 维护，Apify Actor `johnvc/google-scholar-api`）。
- 上游仓库：`johnisanerd/alphaosint-mcp-servers` 的 `servers/google-scholar` 子目录。
- MCP 地址：`https://mcp.apify.com/?tools=johnvc/google-scholar-api`，传输方式为 Streamable HTTP。
- 原生工具：`johnvc--google-scholar-api`，适配器仅通过它调用 `GET /search`，不启动 Actor 批处理，也不调用任何写操作。

## 提供的对象

适配器 ID：`io-github-johnisanerd-google-scholar-2714774e`。

- `paper=<result_id>`：用 `mode=search&cluster=<result_id>` 读取论文及其版本。`result_id` 是 Google Scholar 的论文聚类 ID，可从搜索结果的 `organic_results[].result_id` 获得。
- `citation=<result_id>`：用 `mode=cite&result_id=<result_id>` 读取 MLA、APA、Chicago、BibTeX 等引用格式，并链接回对应的 `paper`。
- `profile=<author_id>`：用 `mode=author_profile&author_id=<author_id>` 读取作者档案，如 h-index、i10-index。`author_id` 可从论文作者信息或 Google Scholar 作者页获得。

清单中的示例 ID 仅展示地址格式，不保证对应真实可检索条目；`LSsXyncAAAAJ` 来自上游文档示例。对象 `data` 保留上游响应的实际结构。

## 搜索

提供搜索入口 `gateway.search:io-github-johnisanerd-google-scholar-2714774e`，使用 `mode=search&q=<关键词>` 查询 `organic_results`。只把具备合法 `result_id` 且能提取到标题、摘要或出版信息的条目转换为 `paper` 引用；结果文本会被压成单行。支持上游文档所述的 `author:`、`source:` 等查询语法。

## 部署与凭据

- `gateway.yaml` 把远端 HTTP 上游绑定为 `google_scholar_api`，供本适配器的 `paper`、`citation`、`profile` 和搜索入口使用。
- 该服务托管在 Apify，请求按 Actor 价格计入调用方的 Apify 账户；需要 Apify 账号及有效访问令牌。交互式 OAuth 不适合网关无人值守场景，因此配置使用静态请求头。
- 部署前设置环境变量 `APIFY_AUTHORIZATION`，其完整值应为 `Bearer <APIFY_TOKEN>`。不要把真实令牌写入仓库或配置文件。
- 未配置令牌时，上游可能返回认证错误，适配器会尽量映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与限制

- 未使用真实 Apify 令牌实测，因为该服务需要付费账号；所有对象读取和搜索均未经过线上验证。
- 响应解析依据已知文档：搜索响应含 `organic_results`，条目含 `result_id` 与 `publication_info`；引用和作者模式返回 JSON 对象。若上游实际字段结构变化，部分搜索条目可能被跳过或读取失败。
- 仅实现文档可确认的 `search`、`cluster`、`cite`、`author_profile` 模式；未实现作者文章列表、引用历史、合著网络和批量 Actor 运行。
- 不传递取消信号到上游工具调用；超时由网关的 `timeout_ms` 控制。
