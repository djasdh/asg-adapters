# The Valuation Street 适配器（the-valuation-street-4ec12fb0）

## 上游与地址
- 上游：The Valuation Street 官方 MCP，仓库 `https://github.com/thevaluationstreet/mcp-server`，版本 1.6.0。
- 使用端点：`https://thevaluationstreet.com/api/mcp/pro`（Streamable HTTP，官方 MCP 注册表远端）。
- 上游 README 同时列出了匿名端点 `https://thevaluationstreet.com/api/mcp`，但节选未给出匿名面的工具名、参数和返回 Schema，本适配器未使用该端点，以免猜测接口。

## 部署
- `gateway.yaml` 通过远端 MCP 源绑定原生只读工具 `get_street_sheet`，适配器代码只通过 `ctx.mcp.call` 访问上游。
- 运行时需要网关注入 `Authorization` 请求头；本适配器不执行任何写操作，不维护会话，也不依赖先前的搜索或工具列表。

## 凭据要求与条件
- `/api/mcp/pro` 需要登录：使用 OAuth 2.1 + PKCE（S256），并授予相应 `pro:*` 读权限（如 `pro:research:read`、`pro:filings:read`、`pro:13f:read`、`pro:account:read`）。
- 本适配器不实现 OAuth 授权流程；请先完成授权，再将访问令牌放入环境变量 `THE_VALUATION_STREET_ACCESS_TOKEN`（配置中仅以 `env:` 占位，不包含实际凭据）。
- 未提供令牌或令牌失效时，上游返回鉴权错误，适配器抛出 `OBJECT_AUTH_REQUIRED`。
- 匿名端点是否能读取本对象未经证实，因此不承诺无凭据可成功读取。

## 对象与调用链
- `the-valuation-street-4ec12fb0@sheet=<ticker>`，例如 `the-valuation-street-4ec12fb0@sheet=AAPL`、`the-valuation-street-4ec12fb0@sheet=MSFT`。
- 解析时校验股票代码格式并转为大写，直接调用上游 `get_street_sheet`，请求参数为 `{ "ticker": "<TICKER>" }`；将返回的结构化内容原样放入 `data`。无分页、无跨对象链接、无搜索能力。
- 上游工具报错时抛出错误，并按错误文本归类为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_UNAVAILABLE`，不会把工具错误当作对象数据返回。

## 未实测与范围说明
- 本适配器未对线上端点进行实际调用，原因是当前没有可用凭据；内容依据注册表信息与 README 节选编写。
- 节选只提供了 `get_street_sheet` 的工具名和“15 年 Street Sheet”用途，没有给出完整 inputSchema；实现按文档中 TICKER 的语义传入 `ticker` 字段，若上游实际字段名或响应结构不同，需要依据真实 Schema 调整。
- 注册表列出的 `macro-data`、`metric`、`stock` 等对象，因节选未给出可核实的工具名、参数与返回结构，未在本适配器中实现，也没有用猜测接口或空壳对象填充；README 中出现的 `list_letters`、`get_letter`、`get_research_module` 同样未纳入。
- 未提供搜索入口：没有可核实的搜索工具或可用的公开检索 URL。
