# Multi Drive 适配器

## 上游与地址

- 上游名称：Multi Drive（Lumman Ltd.）
- 适配器 ID：`multi-drive-624d945c`
- 上游 MCP 地址：`https://drive.lumman.co/mcp`
- 传输方式：Streamable HTTP
- 上游仓库：`https://github.com/lumman-lab/multi-drive`
- 上游版本：`1.0.1`

适配器 ID 是固定标识；Google Drive、OneDrive、Dropbox 是上游数据来源平台，不作为适配器身份的一部分。

## 部署

上游是远端 MCP 服务，无需安装 npm 包。`gateway.yaml` 为每个只读原生工具单独绑定一个远端 MCP 实例：

- `files_search`：用于搜索文件，支撑搜索入口。
- `files_read`：用于按文件 ID 读取文件，支撑 `file` 对象解析。

没有绑定 `files_move`、`files_rename`、`folders_create`、`docs_edit` 等写操作，也没有绑定未使用的 `drives_list`。

## 凭据要求

上游要求 Lumman 账号并至少连接一个网盘，认证方式为 OAuth 2.1，支持动态客户端注册。未登录时不能读取文件，也没有可用的公开匿名示例。

网关片段通过请求头 `Authorization` 传递访问令牌，占位变量为：

```text
MULTI_DRIVE_AUTHORIZATION
```

部署时需要把该环境变量设置为实际值，格式为 `Bearer <access_token>`。该令牌需要由上游 OAuth 流程或兼容的网关 OAuth 能力取得；本适配器不包含 OAuth 回调服务，也不包含任何实际凭据。令牌过期后需要刷新或重新授权。

## 对象与引用

仅声明 `file` 对象，因为节选材料明确给出了 `files_search` 和 `files_read`，但没有给出可独立寻址的 `user` 对象接口或用户 ID 规则，因此不猜测或伪造用户对象。

文件引用格式：

```text
multi-drive-624d945c@file=<base64url(file_id)>
```

示例：

```text
multi-drive-624d945c@file=ZmlsZTEyMw
```

示例仅展示可解析格式，其中的 `file123` 不是上游真实文件 ID。引用自身携带文件 ID，可冷启动直接调用 `files_read`，不依赖之前的搜索、工具列表或会话。

## 搜索

搜索入口为 `gateway.search:multi-drive-624d945c`，调用上游只读工具 `files_search`，参数为 `query`。返回的每条结果包含：

- `ref`：可直接解析的 `multi-drive-624d945c@file=...` 引用。
- `text`：单行摘要，包含文件名、来源平台、修改时间和片段（若上游返回）。

`options.recallLimit` 在适配器内截断结果，最多返回 50 条；未向上游传递未经验证的分页参数。搜索失败返回 `ok: false` 和错误信息。

## 读取与响应解析

`resolve` 从引用中解码文件 ID，调用 `files_read({ file_id })`。上游响应优先读取 `structuredContent`；没有时尝试把文本内容解析为 JSON，解析失败则作为 `content` 文本保留。返回数据始终补上文件 ID。

错误映射：

- 上游提示登录、OAuth、未授权或禁止访问：`OBJECT_AUTH_REQUIRED`
- 上游提示文件不存在：`OBJECT_NOT_FOUND`
- 引用格式错误：`OBJECT_INVALID_REF`
- 其他上游错误：普通错误，不伪造对象

## 未实测与注意事项

- 本适配器未使用真实 Lumman 账号或访问令牌实测，未验证实际网盘内容。
- 节选材料只提供了工具名称和功能描述，没有提供 `files_search`、`files_read` 的完整输入输出 Schema。实现按 `files_search({ query })` 和 `files_read({ file_id })` 调用，并兼容常见的 `files`、`results`、`items`、`data` 等响应包装；部署前应核对上游实际工具 Schema，如参数名不同需要调整。
- 上游 OAuth 令牌的有效期、刷新方式以及网关是否支持 OAuth 动态注册，取决于实际部署环境，未在本适配器中验证。
- 搜索入口只返回上游 `files_search` 能返回的文件；不保证跨所有已连接网盘的完整召回，也不保证未登录、未授权或管理员未批准的网盘可被搜索。
