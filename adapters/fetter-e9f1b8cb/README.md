# Fetter MCP 单源适配器（fetter-e9f1b8cb）

## 上游与地址

- 上游服务：Fetter MCP，目录标识 `io.github.fetter-io/fetter-mcp`，版本 `3.0.1`。
- 仓库：`https://github.com/fetter-io/fetter-mcp`，材料给出的 revision 为 `08f736c69a5a2ea2253fc61666c8df26d6b5247d`。
- MCP 地址：`https://mcp.fetter.io/mcp`。
- 传输方式：远程 `streamable-http`，网关中映射为 `type: http`。
- 凭据要求：根据提供的公开目录与仓库文档，该远程端点无需认证、无 API Key，因此网关片段未配置 `Authorization` 或其他请求头。若上游日后改为需要登录，应在网关中增加仅以 `env:变量名` 形式表示的请求头，不能写入实际凭据。当前未验证带认证的调用方式。

## 部署

`gateway.yaml` 只绑定适配器实际使用的只读工具 `is_vulnerable`，通过 `adapter_only: true` 暴露给适配器，超时为 30000 毫秒。不需要本地安装、`npx` 或 stdio 进程。

## 对象与寻址

上游 `is_vulnerable` 接受精确的包版本和生态，因此本适配器只声明两种可独立寻址的对象：

- `package`：精确版本的软件包及其已知漏洞列表。
  - 格式：`fetter-e9f1b8cb@package=<ecosystem>/<exact-package-spec>`
  - 示例：`fetter-e9f1b8cb@package=npm/lodash@4.17.15`
  - 示例：`fetter-e9f1b8cb@package=python/requests==2.31.0`
- `vulnerability`：指定包版本下的一条漏洞。
  - 格式：`fetter-e9f1b8cb@vulnerability=<ecosystem>/<exact-package-spec>#<vulnerability-id>`
  - 示例：`fetter-e9f1b8cb@vulnerability=npm/lodash@4.17.15#GHSA-p6mc-m468-83gw`

生态名采用上游文档中的 fetter 名称：`python`、`npm`、`cargo`、`gha`、`vscode`、`go`、`ruby`、`php`、`swift`、`nuget`、`pub`、`hex`。包规格沿用上游 `is_vulnerable` 对相应生态的精确版本写法，例如 Python 的 `名称==版本`、其他生态的 `名称@版本`、NuGet 的 `Id@[版本]`。

读取 `package` 时调用 `is_vulnerable`，并在存在漏洞时通过 `links` 关联到同包版本下的 `vulnerability` 对象。读取 `vulnerability` 时同样调用 `is_vulnerable`，在该包版本的漏洞列表中按上游返回的 `id` 精确匹配；匹配不到时返回 `OBJECT_NOT_FOUND`。漏洞对象的数据保留上游漏洞字段，并附带由查询结果得到的 `package` 上下文。所有引用都来自实际查询结果，不生成无法解析的漏洞引用。

## 能力边界

- 仅支持精确版本的包查询，不支持版本范围、需求表达式、最新安全版本查询或跨包漏洞检索，因为当前绑定的上游工具不提供这些语义。
- 上游没有按关键词搜索包或漏洞的工具，因此未声明 `search` 能力或搜索入口。
- 不调用任何写操作，只读。

## 未实测与注意事项

- 本交付未在联网环境中实际调用 `https://mcp.fetter.io/mcp`，因此未核验当前网络可达性、实时数据以及上游错误文本。
- 提供的材料未完整列出 `is_vulnerable` 的全部响应字段；实现按文档明确出现的 `ecosystem`、`package`、`version`、`vulnerable`、`vulnerabilities` 和漏洞 `id` 进行校验，并保留上游返回的其他字段。若上游实际响应缺少这些字段，适配器会显式报错而不会把错误包装成对象。
- 示例中的 `GHSA-p6mc-m468-83gw` 是 `lodash@4.17.15` 对应的公开 OSV/GHSA 漏洞编号，但未在本次环境中向上游实时核验该条记录；实际解析始终以调用时上游返回的数据为准。
