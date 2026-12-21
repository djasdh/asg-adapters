# Discortics Discord 服务器适配器

适配器 ID：`discortics-discord-fc8e1300`。适配器身份与平台分离，平台为 Discord，上游为 Discortics Discord MCP Server。

## 上游与地址
- 上游项目：`Discortics/discortics-mcp`
- 上游 MCP 地址：`https://api.discortics.com/mcp`
- 传输方式：Streamable HTTP
- 本适配器仅绑定一个只读原生工具：`list_servers`

## 对象与地址
- `discortics-discord-fc8e1300@server=<id>`：单个 Discord 服务器对象。
- `discortics-discord-fc8e1300@server_list=all`：服务器引用集合，用于发现可用 `server` 对象。

`<id>` 按上游服务器记录中的常见 ID 字段读取，并限制为 `A-Za-z0-9_-`，以保证生成的引用可再次解析。对象数据保留上游服务器记录字段，并规范化补充字符串形式的 `id` 与 `name`。

## 部署方式
`gateway.yaml` 使用远端 HTTP 源，将原生工具 `list_servers` 单独绑定为 `discortics_list_servers`，并仅由本扩展的 `mcp_sources` 使用。适配器不保留状态，不依赖之前的搜索、工具列表或会话，已知服务器 ID 可冷启动直接解析。

## 凭据要求
上游 README 说明该服务使用 OAuth 2.0 PKCE 动态发现，用户需通过 Discord 登录并授权访问服务器。材料未提供静态 API Key，因此网关配置未写入任何认证请求头或密钥。

部署环境需要具备上游 OAuth 流程能力，并已由用户完成 Discord 登录授权。若网关仅支持通过 `env:NAME` 注入静态请求头，则当前配置可能无法完成 OAuth 授权；此时应先确认网关对远端 MCP OAuth 的支持情况。日志或工具错误中若出现认证相关文本，适配器会返回 `OBJECT_AUTH_REQUIRED`；该判断属于文本启发式，不等同于上游正式错误码。

## 未实现与未实测说明
- 材料仅明确给出 `list_servers`、`get_setup_context` 及若干写操作名称，未给出 `channel`、`chat`、`ticket` 的只读原生工具名称、参数或响应 Schema，因此未实现这三类对象，也未调用任何写操作。
- `get_setup_context` 虽在上游说明中被提及，但返回结构和入参未在材料中给出，且不能据此安全构造独立对象引用，因此未绑定。
- 未发现可验证的搜索接口，故未声明 `search` 能力。
- 尚未使用真实凭据对上游进行实测；响应解析兼容 `structuredContent` 和文本 JSON，并兼容 `servers`、`items`、`result`、`data` 等常见列表字段。如果上游实际响应结构不同，读取会明确报错，而不会把错误当作对象数据。
- 材料未说明分页方式，因此集合一次性返回 `list_servers` 的结果，未生成 `next` 或 `prev` 链接。
