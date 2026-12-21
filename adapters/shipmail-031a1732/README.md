# Shipmail 适配器（shipmail-031a1732）

## 上游与地址

- 上游项目：`shipmail-to/shipmail-mcp`，固定版本 `0.9.19`。
- 上游 npm 包：`shipmail-mcp@0.9.19`，通过 `npx -y shipmail-mcp@0.9.19` 启动 stdio MCP 服务。
- 上游托管 MCP 地址：`https://shipmail.to/api/mcp`（Streamable HTTP，支持 OAuth 或 Bearer API Key）。本适配器采用 stdio 方式，通过环境变量传入 API Key。
- 上游要求 MCP `2026-07-28` 无状态协议；旧式 2025 `initialize` 客户端可能无法连接。

## 部署

1. 在网关宿主环境中设置 `SHIPMAIL_API_KEY`，值为 Shipmail 控制台创建的 `sm_live_...` 密钥。密钥不要写入仓库或 YAML。
2. 保留 `gateway.yaml` 中的四个独立工具绑定，它们分别对应状态查询、邮件线程读取、新闻通讯读取和 Webhook 读取。
3. 网关启动时会按需拉取 npm 包，需要可访问 npm 的网络和 Node.js 20 及以上环境。

## 凭据要求与只读范围

- 所有对象都需要有效的 Shipmail API Key；Shipmail 没有在本次材料中可用的免凭据公开数据接口。
- 仅绑定并调用读取工具：`shipmail_status`、`get_thread`、`get_newsletter`、`get_webhook`。不执行发送、创建、修改、删除或其他写操作。
- 部分工具需要 `organization_id`，因此邮件、新闻通讯和 Webhook 的 ref 使用 `组织ID/资源ID` 形式。`account=status` 无需额外参数，可用于确认当前连接的组织和权限。
- 未提供搜索能力：材料没有确认可用于关键字搜索的只读工具，也没有可安全映射的搜索参数与结果结构。

## 对象与示例

- `shipmail-031a1732@account=status`：当前连接的组织、套餐和凭据权限概览。
- `shipmail-031a1732@email=<organizationId>/<threadId>`：指定组织中的邮件会话线程。
- `shipmail-031a1732@newsletter=<organizationId>/<newsletterId>`：指定组织中的新闻通讯。
- `shipmail-031a1732@webhook=<organizationId>/<webhookId>`：指定组织中的 Webhook。

示例中的 `org_id`、`thread_id`、`newsletter_id`、`webhook_id` 只是地址格式占位符，不代表上游真实存在的记录；实际使用时必须填写上游返回的真实 ID。

## 未实测情况

本适配器在交付时没有可用的 Shipmail API Key，未对线上接口进行实际调用验证。工具名和参数名依据节选中的服务说明及 Schema 导入名称推断：`shipmail_status` 有明确调用说明，`get_thread`、`get_newsletter`、`get_webhook` 与对应 Schema 语义一致，但上游实际注册名称、是否需要额外参数以及返回字段仍可能随版本变化。若线上失败，应优先核对固定版本中的工具清单，并对错误中的鉴权、未找到和响应格式进行确认。
