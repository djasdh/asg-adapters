# AgentAlerts 适配器（agentalerts-841147fa）

## 上游与地址
- 上游：AgentAlerts，MCP 注册名 `io.github.jirizaloudek/agentalerts`，版本 `0.6.0`。
- 仓库：<https://github.com/jirizaloudek/agent-game-alert>
- 远端 MCP：<https://alerts.datacensus.org/mcp>（Streamable HTTP）。
- 适配器标识：`agentalerts-841147fa`；平台名称与适配器身份分开记录。

## 提供的对象
- `agentalerts-841147fa@alert=<id>`：警报详情。
- `agentalerts-841147fa@filing=<accession>`：SEC 文件详情。
- `agentalerts-841147fa@crypto=<symbol>`：加密货币品种。
- `agentalerts-841147fa@price=<base>/<quote>`：加密货币或外汇价格。

未声明 `api` 对象，因为注册表信息中的 `api` 更接近接口元信息，不是需要独立寻址的业务数据。未提供搜索能力，因为材料中没有可核验的搜索工具及其输入结构。所有解析均直接按 ref 冷启动，不依赖历史搜索或会话。

## 部署
`gateway.yaml` 直接以远端方式接入上游 MCP，不需要本地安装命令或 npm 包。每个上游工具单独绑定一个实例，供适配器只读调用。

## 凭据要求
材料未要求凭据，因此未配置请求头，也未假定存在可用的免费额度或匿名访问权限。如果实际部署要求鉴权，可在 `transport` 下增加 `headers`，并且只使用 `env:变量名` 占位符，例如用 `Authorization: "env:AGENTALERTS_TOKEN"` 配置密钥；不要把真实值写入仓库或配置文件。

## 未实测与限制
当前材料只包含 MCP 注册表元数据和对象标签，没有包含上游 `tools/list`、工具参数 Schema 或真实响应样例。因此以下内容需在部署前核对：
- `gateway.yaml` 中的原生工具名 `get_alert`、`get_filing`、`get_crypto`、`get_price` 目前按对象语义做了保守绑定，需用上游工具清单确认。
- 参数名 `id`、`accession_number`、`symbol` 以及价格对采用 `BASE/QUOTE` 的形式，都未在真实上游上验证。
- 示例中的警报编号 `1`、申报编号 `0000320193-24-000123` 只用于展示合法格式，不保证上游存在对应记录。
- 未验证匿名访问是否可用、响应字段结构以及接口限流情况。

未执行任何实测，包括未实际调用上游、未运行搜索，也未调用任何创建、修改或删除类操作。实现保持只读；如果上游返回错误或非 JSON 内容，适配器会抛出错误，而不会把工具错误包装成业务对象。
