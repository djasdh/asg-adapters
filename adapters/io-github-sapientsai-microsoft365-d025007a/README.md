# Microsoft 365 只读适配器

适配器 ID：`io-github-sapientsai-microsoft365-d025007a`

## 上游与地址

- 上游项目：`sapientsai/microsoft365-mcp-server`，revision `98d5c55d4c44c357aff144e1259c56fbf32377a0`
- npm 包：`microsoft365-mcp-server@1.7.1`，以 stdio MCP 服务运行
- 目标服务：Microsoft 365 / Microsoft Graph，上游实际访问 `https://graph.microsoft.com/v1.0`
- 本适配器使用的原生工具：`graph_query`（节选 README 明示的通用 Graph 查询工具）
- 适配器只发送 `GET` 请求，并在网关环境中设置 `MS365_READ_ONLY=true`；不调用发送、修改、删除等写操作

对象地址格式（`<id>` 为 Graph 返回的不透明对象 ID）：

- `io-github-sapientsai-microsoft365-d025007a@contact=<id>`：Outlook 联系人
- `io-github-sapientsai-microsoft365-d025007a@email=<id>`：Outlook 邮件
- `io-github-sapientsai-microsoft365-d025007a@file=<id>`：OneDrive 文件或文件夹

manifest 中的地址示例与真实 Graph ID 格式一致，但只是格式示例，不保证对应某个现存对象。实际使用时请用搜索返回的 `ref`，或从 Graph 取得的真实 ID 替换。

## 搜索行为

搜索工具 ID：`gateway.search:io-github-sapientsai-microsoft365-d025007a`

- 邮件：调用 `/me/messages?$search=...`，按用户输入的查询搜索当前用户的 Outlook 邮件
- 文件：调用 `/me/drive/root/search(q='...')`，搜索当前用户 OneDrive 根目录下的文件与文件夹
- 联系人：读取当前用户前 50 个联系人后在适配器内按姓名、邮箱、公司、职位做不区分大小写的包含匹配（Graph 联系人接口未在此处使用服务端全文搜索）
- 结果返回 `email=<id>`、`contact=<id>`、`file=<id>` 形式的适配器引用，`text` 为单行摘要
- 各来源并行查询；部分来源失败时仍返回其他来源的成功结果，全部失败时返回 `{ok:false, error:{kind:"api", message}}`
- `recallLimit` 被限制在 1 到 50 之间，作为总结果数上限

搜索只返回当前登录用户本来就能访问的数据。没有搜索结果时，若某个来源的 ID 来自其他途径，仍可直接用对象地址冷启动读取。

## 部署与凭据要求

本适配器需要登录 Microsoft 365。先在 Microsoft Entra ID 注册应用，按上游 README 配置重定向 URI（本地交互登录使用 `http://localhost`，桌面/移动平台）并授予委托权限。本适配器读取 `/me` 下的联系人、邮件和 OneDrive，建议至少授予以下只读委托权限并同意管理员/用户授权：

- `User.Read`
- `Mail.Read`
- `Contacts.Read`
- `Files.Read`
- `offline_access`（刷新令牌）

网关配置会启动：

```text
npx -y microsoft365-mcp-server@1.7.1
```

并只注册 `graph_query`。需要在网关运行环境中提供以下变量（不要把真实值写入仓库或配置文件）：

- `MS365_CLIENT_ID`：必填，Entra 应用（客户端）ID
- `MS365_TENANT_ID`：必填，租户 ID；仅支持多租户/个人账户时可用 `common`，仅支持组织时可用 `organizations`
- `MS365_AUTH_MODE`：通常设为 `interactive`
- `MS365_USE_DEVICE_CODE`：本地有浏览器时设为 `false`；无浏览器的服务器设为 `true`，由上游在日志中输出设备代码，再由用户在浏览器完成登录

本适配器固定访问 `/me`，必须以委托用户身份访问，因此不适用于仅配置应用权限的 `MS365_ORG_MODE=true` 模式。若改用 `oauth-proxy`、`client-token` 等模式，需要相应增加 `MS365_OAUTH_BASE_URL` 或 `MS365_ACCESS_TOKEN` 等上游环境变量，并确保所用令牌是具备上述只读权限的委托用户令牌；修改 `gateway.yaml` 的 `env` 时仍只能使用 `env:变量名` 占位符。

## 未实测情况与限制

- 编写时没有可用的 Microsoft Entra 应用注册、用户账号或委托令牌，因此没有对真实 Microsoft 365 租户执行端到端调用；登录流程、权限同意、搜索结果和对象解析均未实测。
- 任务节选只给出了 README 摘要，其中明确存在 `graph_query`，但没有该工具的完整输入 Schema。当前实现按通用 Graph 查询约定传入 `{method:"GET", endpoint:"..."}`，并按 `structuredContent` 或文本 JSON 解析响应；如果上游实际参数名或响应包装不同，需要在接入真实服务后调整 `graphGet` 的调用与解析。
- Graph 对象 ID 为不透明字符串，示例 ID 不代表可用数据；对象读取要求当前用户对目标联系人有权限、对目标邮件在相应邮箱中可读、对目标 OneDrive 项有读取权限。
- 联系人搜索基于前 50 个联系人的本地过滤，不保证覆盖联系人数量很多时的全部匹配项。
- 上游若返回 401/403 类错误，适配器抛出 `OBJECT_AUTH_REQUIRED`；返回 404 类错误抛出 `OBJECT_NOT_FOUND`；其他失败抛出 `OBJECT_UPSTREAM`。
