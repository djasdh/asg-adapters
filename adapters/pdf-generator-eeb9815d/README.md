# PDF Generator API ASG 单源适配器

## 上游与地址

- 上游：PDF Generator API 官方 MCP Server，registry ID 为 `com.pdfgeneratorapi/mcp-server`，仓库为 `pdfgeneratorapi/mcp-server`，版本 `7.1.1`，revision `07a494360ea5f03578744d302b28be8b7c99ad1c`。
- 上游地址：`https://mcp.pdfgeneratorapi.com/mcp`（Streamable HTTP）。
- 本适配器 ID：`pdf-generator-eeb9815d`。这是 ASG 适配器身份，不是上游平台身份。

## 部署

- 适配器通过 `gateway.yaml` 以远程 HTTP MCP 方式接入上游，仅绑定上游元工具 `read_operation`。
- 上游 `package.json` 标记为 `private`，README 也只给出托管地址及 `mcp-remote` 桥接方式；因此不提供本地 `npx` 包启动配置。
- 上游官方说明其对外只列出六个元工具，业务操作通过 `search_operations`、`describe_operation` 及按读写类型划分的运行工具访问。本适配器只使用只读的 `read_operation`。

## 凭据要求

- 官方 README 说明：客户端连接上游时会打开 PDF Generator API 登录页，由用户选择工作区、模块权限和授权时长；不需要也不提供静态 API key 或 token。
- 本适配器没有在 `gateway.yaml` 中写入任何密钥或 `Authorization` 头。网关需要支持该远程 MCP 的 OAuth 登录/授权流程，或复用已经授权的上游连接；否则只读调用会因鉴权失败。
- 上游 stdio 本地开发模式提到的 `MCP_DEV_API_TOKEN` 不适用于本远程 HTTP 部署，本适配器不采用。
- 未配置、未持有任何真实凭据。

## 已暴露对象

### `api`

- 地址：`pdf-generator-eeb9815d@api=status`
- 说明：读取 PDF Generator API 服务状态/健康信息，对应只读操作 `get_status`（上游定义为 `GET /status`）。
- 这是优先提供的实际动态数据入口；但由于上游 MCP 使用登录授权，**未验证在未登录状态下是否可匿名读取**。

### `template`

- 地址：`pdf-generator-eeb9815d@template=<templateId>`
- 说明：按上游模板 ID 读取单个模板，对应只读操作 `get_template`，内部参数为 `template_id`。
- 纯数字 ID 按数字传给上游，其他标识符按字符串传递。
- 示例中的 `123` 仅示意地址格式，不表示该模板真实存在；模板 ID 应由上游实际返回。

## 未实现的能力与原因

- 未暴露表单、工作区、生成文档及模板列表等对象：任务节选只给出操作类别或部分操作名称，未提供这些对象的确切只读操作 ID、入参 Schema、分页结构和响应字段。按“不猜测上游接口、不伪造 ID”的原则，不实现未查证的能力。
- 未实现搜索：`provides` 为空，不提供 search engine；不改用会写入或消耗额度的操作来冒充查询。
- 严格只读：不调用 `call_operation`、`update_operation`、`delete_operation`、`run_builder_tool`、`generate_document` 等会产生、修改或删除数据的操作，也不调用可能返回二进制或计费的预览/转换操作。

## 实现说明

- 仅通过 `ctx.mcp.call('read_operation', ...)` 访问上游；地址解析、参数转换、结果解析和错误映射均封装在 `index.mjs` 中。
- 任务节选没有给出 `read_operation` 的入参 Schema。实现以 `{ operation, arguments }` 为主，并在字段名不匹配时有限回退到 `parameters`、`args`、`operation_id`；遇到明显鉴权错误时立即停止重试。该兼容层未在真实账号下验证。
- 响应优先读取 `structuredContent`，否则解析首个文本内容为 JSON；结果必须是对象，否则报错，不把错误或空壳当对象返回。
- 错误：未知地址使用 `OBJECT_INVALID_REF`；鉴权相关失败使用 `OBJECT_AUTH_REQUIRED`；其他上游或解析失败抛出普通错误。

## 未实测情况

- 未使用真实 PDF Generator API 账号登录，未对任何对象执行线上 fetch。
- 未验证 OAuth 后的 `get_status`、`get_template` 实际返回结构、模板 ID 格式、`template_id` 参数名、`read_operation` 的准确入参字段、权限限制及限流行为。
- 未验证网关对远程 OAuth 流程的支持方式；若网关无法完成上游授权，需先在网关侧建立已授权的 MCP 连接。
