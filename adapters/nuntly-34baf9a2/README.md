# nuntly-34baf9a2

## 上游

- 产品：Nuntly（注册表名 `com.nuntly/mcp`，仓库 `nuntly/nuntly-mcp`）
- 远端 MCP：`https://mcp.nuntly.com/mcp`，传输方式为 Streamable HTTP
- 仓库版本：`@nuntly/sdk-mcp` 2.3.0；注册表声明的远端服务版本为 2.2.0
- 证据版本：`9c04c7489e89e1b31726f680c9359df14ce44bbf`
- 本适配器只使用只读工具 `retrieve-email` 与 `retrieve-api-key`

## 对象与地址

- `nuntly-34baf9a2@email=<id>`：读取一封邮件，调用 `retrieve-email`
- `nuntly-34baf9a2@api=<id>`：读取一条 API Key 记录，调用 `retrieve-api-key`

`comment` 未声明：提供的上游工具清单中没有评论相关工具，不能把其他资源冒充为评论。

适配器不提供搜索能力，也不包含创建、发送、回复、更新或删除等写操作。

## 部署

`gateway.yaml` 通过远端 HTTP 直接连接 Nuntly MCP。两个原生工具分别绑定为独立实例 `nuntly_retrieve_email` 和 `nuntly_retrieve_api_key`，均处于 `adapter_only` 模式，不暴露为网关通用工具。无需本地启动 `npx @nuntly/sdk-mcp`。

## 凭据要求

两个对象都需要 Nuntly 凭据，没有可匿名读取的公开对象。上游接受：

- `Authorization: Bearer <ntly_ API key>`
- 或省略该头并使用 OAuth 登录

本适配器只配置 API Key 方式：在网关环境中设置 `NUNTLY_AUTHORIZATION`，值为完整的 Authorization 头内容（包括 `Bearer ` 前缀），不要写入仓库。OAuth 流程未接入。

## 未实测情况

- 当前没有可用 Nuntly 凭据，远端连接、鉴权、两个读取工具的参数和响应均未实测。
- 提供的仓库节选只有工具名称和 README，没有工具输入 Schema。适配器按资源读取工具的常见形式向 `retrieve-email` 和 `retrieve-api-key` 传入 `{ "id": "<id>" }`。如果上游实际字段不是 `id`，需要按真实 Schema 调整。
- 响应优先读取 `structuredContent`；否则解析第一个文本内容块并尝试 JSON 解析。若上游返回包装结构而非直接资源对象，当前实现会原样返回该结构。
- 对象示例仅示出可解析的地址和 ID 格式，不代表上游已存在对应记录。
- 错误码基于上游错误文本中的鉴权、404 等关键词归类，未经过真实错误响应验证。
- `api` 对象可能返回 API Key 元数据或敏感字段；调用方应按密钥数据保护返回内容。
