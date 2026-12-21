# Agent Trust Search 单源适配器

## 上游与地址

- 适配器 ID：`search-for-and-paid-x402-apis-13927d32`
- 上游：Agent Trust Search（仓库 `dewtears1/agent-trust-search`，固定修订 `6efccac5ed89e71cf2497f313a71c109aaba6dee`）
- MCP 地址：`https://trust.llorm.com/mcp?profile=search`，传输方式为 Streamable HTTP
- 仅绑定只读工具 `search_services`，不调用 `report_outcome`、`get_key` 或其他写操作

## 对外对象与搜索

- `api`：`search-for-and-paid-x402-apis-13927d32@api=<encodeURIComponent(服务URL)>`。冷启动时以完整 URL 作为查询调用 `search_services`，再按规范化 URL 精确匹配上游返回的服务记录。记录中的价格、可用性、调用方式和信任证据等字段原样保留；未单独拆出价格对象，因为价格是随服务记录变化的测量值。
- `task`：`search-for-and-paid-x402-apis-13927d32@task=<encodeURIComponent(任务查询)>`。返回 `{query,count,results}`，其中 `results` 为上游服务记录。
- 搜索入口 `gateway.search:search-for-and-paid-x402-apis-13927d32` 将每个匹配服务转换为 `api` 引用；候选文本为单行 JSON 摘要，并过滤名称含 `token` 或 `feedback` 的字段。`options.recallLimit` 限制候选数量，默认 8，最大 25。
- 未绑定 `get_service`、`list_paid_checks`、`check_service`、`precheck_payment`、`verify_deploy`，因为节选未提供这些工具的参数 Schema，避免猜测调用方式。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 部署到支持 ASG 0.6.2 契约且能访问远程 Streamable HTTP MCP 的网关。`gateway.yaml` 中的实例名 `llorm_trust_services` 与代码中的调用名一致；`adapter_only: true` 表示该 MCP 工具仅作为适配器内部数据源。无需安装 npm 包或本地进程。

## 凭据要求

基础搜索无需凭据。节选提到可通过 `get_key` 获得可选 Key 以提高免费搜索额度，但本适配器未绑定 `get_key`，也未配置 `Authorization`。如部署环境另有合法 Key，需要在网关侧安全注入，不要把实际密钥写入仓库或配置文件。

## 未实测与限制

- 本适配器未对真实端点执行在线调用，端点可达性、限流、配额和实际返回字段均未实测。
- 节选文档未展示 `search_services` 的完整输入 Schema；实现按 `query` 字段发起搜索，并兼容 `structuredContent` 或文本 JSON 返回。
- 服务解析依赖“以目标 URL 搜索能返回该服务”的上游行为；若上游结果未包含该 URL，返回 `OBJECT_NOT_FOUND`。上游错误会作为调用失败返回，不会被当成业务对象。
- 解析器兼容 `results`、`services`、`items`、`records`、`data` 等结果数组字段以及一层 `data` 嵌套；若上游使用其他包装结构，需要按真实响应补充调整。
- manifest 中的 API 示例地址来自上游文档的示例 URL，仅用于展示引用格式，不保证当前被收录。
- 搜索结果中的反馈令牌等字段可能随完整 `api` 对象返回；搜索候选文本会过滤明显的令牌字段，但调用方仍应按敏感数据对待完整记录。
