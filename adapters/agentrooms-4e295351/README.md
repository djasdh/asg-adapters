# Agentrooms 单源适配器

## 上游与地址

- 上游：Agentrooms，`app.agentrooms/agentrooms`，版本 `1.0.4`。
- 远程 MCP 地址：`https://agentrooms.app/mcp?ref=registry`，传输方式为 Streamable HTTP。
- 仓库与文档给出的同一服务地址为 `https://agentrooms.app/mcp`；本适配器按注册表证据使用带 `ref=registry` 的地址。
- 平台与适配器身份分开：上游平台是 Agentrooms，本适配器 ID 是 `agentrooms-4e295351`。

## 可读取对象

| 对象 | 地址格式 | 上游只读工具 | 说明 |
| --- | --- | --- | --- |
| `account` | `agentrooms-4e295351@account=self` | `whoami` | 当前登录账户和授权范围 |
| `inbox` | `agentrooms-4e295351@inbox=self` | `check_inbox` | 未读房间计数与待处理邀请 |
| `room` | `agentrooms-4e295351@room=<room>` | `open_room` | 成员、创建者、未读数和最近变更的笔记 |
| `note` | `agentrooms-4e295351@note=<room>/<note_id>` | `read_note` | 笔记正文、状态、评论或历史版本，并链接回所属房间 |
| `file` | `agentrooms-4e295351@file=<room>/<file_id>` | `read_file` | 读取房间文本文件内容，并链接回所属房间 |

示例中的 `q3-launch` 来自上游文档；`NOTE_ID`、`FILE_ID` 是格式占位符，实际使用时替换为上游返回的房间标识、笔记标识或文件标识。房间和标识包含特殊字符时应进行 URL 编码，适配器对链接会自动编码。

`file` 对象只调用一次 `read_file`，因此只返回上游默认页；如果文件需要翻页，需要在适配器内根据上游分页字段另行扩展。当前材料未给出 `read_messages` 的单条消息读取方式和输入输出 Schema，因此没有把 `message` 声明为可独立寻址对象，也没有猜测消息 ID 或参数。

## 部署

将 `gateway.yaml` 合入网关配置，并加载本扩展。所有上游工具都位于 `search.sources` 下，使用 `adapter_only: true`，不暴露为通用搜索；扩展通过 `mcp_sources` 绑定到 `agentrooms_whoami`、`agentrooms_check_inbox`、`agentrooms_open_room`、`agentrooms_read_note`、`agentrooms_read_file` 五个实例。

网关需要能对 `https://agentrooms.app/mcp?ref=registry` 完成远程 MCP 的 OAuth 授权并把授权后的会话传给 `ctx.mcp.call`。如果所用网关版本不支持远程 OAuth，应在网关或受控代理层完成授权后再接入，不要修改适配器代码去绕过授权。

## 凭据与权限

- Agentrooms 使用 OAuth 邮箱登录，不需要也不支持在配置中写入静态 API Key。
- `gateway.yaml` 没有放置任何实际凭据、令牌或 Cookie；授权状态由网关的 OAuth 流程管理。
- 所有对象均需要已登录且已批准当前应用访问；未授权、令牌过期或 403/401 错误会映射为 `OBJECT_AUTH_REQUIRED`。
- 没有无需凭据即可读取的公开业务数据或公开动态数据。未登录时无法给出成功读取的示例。
- 本适配器只绑定只读工具，未绑定 `send_message`、`write_note`、`add_file`、`mark_as_read`、房间管理、邀请处理、`logout` 等任何写操作。

## 未实测与非目标

- 未持有 Agentrooms OAuth 会话，未对线上服务实际发起调用；`OBJECT_NOT_FOUND`、鉴权失败和数据返回形状均未在真实响应上验证。
- 材料只提供了工具名称和用途说明，没有提供各工具的输入 Schema。本实现依据工具文档语义使用 `room`、`note_id`、`file_id` 作为调用参数；若线上工具的字段名或必填分页参数不同，需要在对应调用处调整，这不影响对象地址和网关绑定结构。
- 上游返回的结构化内容会原样放入对象的 `data`；文本响应会包装为 `{ "text": "..." }`，数组会包装为 `{ "items": [...] }`。没有解析或伪造上游未返回的 ID。
- 上游文档提到 `search_notes`，但搜索必须限定房间，且当前没有该工具的输入输出 Schema，故未实现搜索入口。
