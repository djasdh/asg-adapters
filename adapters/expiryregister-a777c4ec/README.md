# ExpiryRegister 单源适配器

## 上游

- 服务名称：ExpiryRegister（`com.expiryregister/expiryregister`）
- MCP 地址：`https://mcp.expiryregister.com/mcp`
- 传输方式：远端 Streamable HTTP
- 仓库：`https://github.com/expiryregister/expiryregister-mcp-server`
- 上游版本：`0.1.2`
- 官方网站：`https://expiryregister.com`

本适配器只使用上游公开文档中可确认的只读工具：`get_account_status` 和 `list_items`。`add_item`、`update_item`、`remove_item`、`set_reminder_schedule`、`set_escalation_contacts` 等写入或变更类工具均未接入。

## 适配器地址

适配器 ID 为 `expiryregister-a777c4ec`，与上游服务身份分开。当前提供两个可独立寻址的只读对象：

| 对象 | 地址 | 上游工具 | 说明 |
|---|---|---|---|
| `account` | `expiryregister-a777c4ec@account=status` | `get_account_status` | 检查账户是否已可用于读取登记事项 |
| `items` | `expiryregister-a777c4ec@items=all` | `list_items` | 读取默认事项清单 |

`items` 对象直接承载上游列表结果，不把单条记录伪造为可解析引用。原因：现有材料没有提供单条事项的稳定标识字段、单条读取工具或完整响应 Schema，无法保证逐条引用可冷启动读取。因此未声明 `item` 集合类型，也未添加分页或对象间链接。

## 凭据与访问条件

- 上游要求注册 ExpiryRegister 账户，并通过浏览器完成 OAuth 登录授权。
- 公开材料没有说明静态 API Key、Bearer Token 或其他可配置的长期凭据方式，因此 `gateway.yaml` 未填写 `Authorization` 请求头，也没有可用 `env:` 占位符表达的密钥。
- 运行网关的环境需要支持该远端 MCP 的 OAuth 流程，或由部署方在网关层提供等价的授权能力。仅部署配置文件而不完成 OAuth 时，上游通常返回未授权错误；适配器会将其转换为 `OBJECT_AUTH_REQUIRED`。
- 本文不包含任何实际凭据。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 中的片段合并到 ASG 网关配置。网关会把 `get_account_status` 和 `list_items` 分别绑定为独立 MCP 源，且均标记为 `adapter_only`，再挂载到扩展 `expiryregister-a777c4ec`。

适配器不需要安装依赖，也不调用本地上游命令。所有读取都通过 `ctx.mcp.call` 发往远端 MCP 服务。

## 搜索能力

未提供搜索能力。虽然 `list_items` 的文档说明可以按到期窗口、负责人或状态列出事项，但现有材料没有给出这些过滤参数的实际名称、取值格式和响应结构。为避免猜测接口，本适配器不注册 `gateway.search:expiryregister-a777c4ec` 搜索引擎。

## 解析与错误处理

- 优先使用上游返回的 `structuredContent`。
- 没有结构化内容时，尝试解析文本内容中的 JSON 对象；若为 JSON 数组，则包装为 `{ "items": [...] }`；若为普通文本，则原样放入 `{ "text": "..." }`。这保留了上游实际内容，不构造业务记录。
- 上游返回 `isError` 时抛出读取失败；错误信息或调用异常表现为未授权、401、OAuth 或登录要求时，抛出带 `OBJECT_AUTH_REQUIRED` 的错误。
- 未知地址抛出 `OBJECT_INVALID_REF`。

## 未实测情况

因当前环境没有 ExpiryRegister 账户，也没有完成 OAuth，以下内容未实测：

- 两个只读工具在不带参数调用时的实际响应和字段结构。
- `get_account_status` 在未完成账户配置、订阅或授权时的具体错误文本。
- `list_items` 无过滤条件时是否允许调用、默认返回范围及分页行为。
- 网关自身对 OAuth 远端 MCP 的交互和令牌刷新能力。

已确认的是公开端点地址、服务身份、工具名称及只读用途；未确认的单条事项标识、过滤参数和分页约定均未写入实现。
