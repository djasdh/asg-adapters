# Web Search API Eval 适配器

## 上游

- 上游项目：`psinglap/websearch-api-eval`，MCP 服务名为 **Web Search API Eval**。
-  hosted MCP 地址：`https://websearch-api-eval.psberkeleymba.workers.dev/mcp`，传输方式为 Streamable HTTP。
- 上游提供四个网页搜索 API 在 30 个智能体查询上的公开基准结果，覆盖 You.com、Tavily、Exa、Parallel，以及 GTM、保险、金融三个场景。数据是固定快照，不是实时搜索或动态行情。

## 对象与地址

适配器标识为 `web-search-eval-d43c3e7e`，对象地址前缀与标识一致。

- `web-search-eval-d43c3e7e@scorecard=overall`
- `web-search-eval-d43c3e7e@scorecard=gtm`
- `web-search-eval-d43c3e7e@scorecard=insurance`
- `web-search-eval-d43c3e7e@scorecard=finance`
- `web-search-eval-d43c3e7e@overall_report=latest`
- `web-search-eval-d43c3e7e@methodology=latest`

`scorecard` 调用上游 `get_scorecard`；`overall_report` 调用 `get_overall_results`；`methodology` 调用 `get_methodology`。

## 部署

将 `gateway.yaml` 合并到网关配置，并部署 `asg-extension.json` 与 `index.mjs`。三个上游工具分别绑定为独立的 `mcp_sources` 实例，统一通过远程 HTTP MCP 访问。

## 凭据要求

托管的只读 MCP 端点无需登录、Cookie 或 API 密钥。仅当改用本地 npm 包并调用 `run_live_search` 时才需要搜索服务商密钥；本适配器未使用该工具，也不需要任何凭据。配置中未包含实际密钥。

## 未实测与范围说明

- 本适配器基于仓库文档和节选的 MCP 服务端代码编写，未在真实网关环境中实际调用上游。
- 上游记分卡、总体报告和方法论在文档与代码中明确为只读文本输出；适配器按文本内容读取。
- 仅实现输入和用途有明确证据的对象。`get_question`、`compare_providers`、`recommend_provider`、`get_charts`、`list_questions` 等工具的参数或返回结构未在节选中完整给出，因此未猜测其地址格式。
- 上游基准结果是已发布的固定快照，不包含实时搜索结果；`search`、`fetch` 及需要密钥的 `run_live_search` 未纳入。
