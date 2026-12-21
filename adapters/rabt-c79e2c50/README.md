# Rabt 适配器（rabt-c79e2c50）

## 上游与地址

- 上游服务：Rabt（systems.rabt/rabt），面向 WhatsApp、Instagram、Facebook、X、TikTok、邮件、电话和网站聊天等渠道的客服收件箱平台。
- 上游仓库：https://github.com/rabt-systems/rabt-mcp
- 上游 MCP 地址：`https://api.rabt.systems/mcp`，传输方式为 Streamable HTTP。
- 已知原生工具名称：`answer`、`chat`、`email`（标题分别为 Answer、Chat、Email）。

## 部署方式

- 本适配器不需要本地 npm 依赖，`index.mjs` 为纯 ESM 模块。
- `gateway.yaml` 通过远端 HTTP 直接连接上述 MCP 地址，并将三个原生工具分别绑定为 `rabt_answer`、`rabt_chat`、`rabt_email`，由扩展 `rabt-c79e2c50` 引用。
- 网关需要支持远端 MCP 的 OAuth 流程，或由部署环境完成授权后保持会话；当前配置未写入任何实际凭据。

## 凭据要求

- 上游要求 Rabt 账号，使用 OAuth 2.1 与 PKCE 登录，文档说明不需要 API Key。
- 读取任何业务数据都需要有效的 Rabt 账号授权。
- 本交付不包含任何实际账号、令牌、Cookie 或密钥。

## 已实现能力与限制

- 当前材料仅提供了上述三个工具的**名称与标题**，没有提供输入参数 Schema、返回结构、对象 ID 规则、分页方式或只读/写入语义。
- 因此适配器**不声明任何对象，也不提供搜索能力**，避免猜测上游参数、伪造 ID 或把写入型工具错误地暴露为可读对象。
- `resolve` 对任何地址均返回 `OBJECT_INVALID_REF`，不会调用上游工具。
- 若后续补充工具 Schema 并确认相关工具为只读查询，可再按真实字段增加可独立寻址的对象或搜索入口。

## 未实测情况

- 未使用真实 Rabt 账号登录，未对 `https://api.rabt.systems/mcp` 执行真实工具调用。
- 未验证 `answer`、`chat`、`email` 三个工具的参数、返回内容、分页以及是否具有写入副作用。
- 未验证网关对远端 Streamable HTTP MCP 的 OAuth 授权交互是否可直接完成。
