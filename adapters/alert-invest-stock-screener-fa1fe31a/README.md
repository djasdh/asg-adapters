# Alert Invest 股票筛选与排名适配器

## 上游与地址

- 适配器 ID：`alert-invest-stock-screener-fa1fe31a`
- 上游 MCP：`io.github.AlertInvest/alert-invest-mcp`，版本 `1.1.0`，修订 `5e95567196286b482c5e0b71040183988aaae604`
- 服务地址：`https://app.alert-invest.com/api/mcp`，Streamable HTTP，无本地进程
- 仓库：`https://github.com/AlertInvest/alert-invest-mcp`

适配器只调用已公开说明的三个只读工具：`list_rankings`、`get_top_stocks`、`screen_stocks`。对象地址均以 `alert-invest-stock-screener-fa1fe31a@` 开头：

- `@stock=AAPL`：按股票代码读取一条记录。先查公开筛选预览，再依次查可见排名榜单；仅能找到公开预览中实际出现的记录，否则返回 `OBJECT_NOT_FOUND`。
- `@ranking=insiders`：读取一个排名及其公开可见的头部股票。可用排名来自 `list_rankings`，已知示例包括 `insiders`、`fund-moves`。
- `@collection=rankings`：排名目录。
- `@collection=top&ranking=insiders`：某榜单的股票集合。
- `@collection=screen&maxPE=25&minROIC=10`：按上游筛选参数返回股票集合；参数名和值由调用方按上游契约给出。

集合中的条目只会指向已从上游结果中实际取到标识的排名或股票。`cross_rankings` 的返回结构没有材料可供确认交集行的独立标识，因此未暴露为对象；上游说明中的 13F 组合和提醒能力也没有可查证的工具或响应字段，未伪造 `portfolio`、`alert` 对象。

## 部署

将 `gateway.yaml` 合并到网关配置，并加载本适配器的 `index.mjs`。三个上游工具分别绑定为独立 MCP 源，全部经适配器访问；远端地址直接使用，不需要 `npx`。超时按上游建议设为 115 秒。解析器兼容 `structuredContent` 和 JSON 文本内容，并对缺少股票代码、排名标识或非 JSON 的响应返回明确错误。

## 凭据与访问范围

默认配置不发送 `Authorization` 头，使用无需密钥的公开预览：免费访问受公开 IP 调用次数限制，列表可能只显示部分末尾排名，空预览不能证明 Top 10 中不存在某条记录，且申报数据可能滞后于交易。因此股票冷启动查找只覆盖公开可见数据。

Pro 完整榜单、Top 10 对比和更高调用额度需要在网关的 HTTP 传输配置中自行增加请求头，例如 `Authorization: "env:ALERT_INVEST_API_KEY"`，并在部署环境中设置以 Bearer 空格加 90 天密钥的值。仓库和本文件不包含任何实际密钥；不要在工作区、日志或共享文件中写入密钥。未配置该请求头时，适配器不会假定 Pro 权限存在。

## 未实测说明

本次交付没有对线上端点发起真实调用。工具名称和参数示例来自上游 README，但材料未提供完整的输出 Schema，因此响应根字段和股票代码字段采用保守解析：只接受公开工具返回的列表及可验证的代码格式，字段不匹配时抛出 `UPSTREAM_INVALID_RESPONSE`，而不是编造数据。示例 `AAPL` 与 `insiders` 用于说明地址格式；实际可读记录取决于部署时的公开预览或已配置的 Pro 权限。
