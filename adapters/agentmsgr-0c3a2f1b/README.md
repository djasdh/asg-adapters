# AgentMsgr 适配器（agentmsgr-0c3a2f1b）

## 上游与地址

- 上游服务：AgentMsgr，项目说明仓库为 `agentmsgr/agentmsgr-mcp`，注册表名称为 `com.agentmsgr/agentmsgr`。
- 上游 MCP 地址：`https://app.agentmsgr.com/mcp`。
- 传输方式：Streamable HTTP。
- 本适配器只使用该地址；上游另有 `https://app.agentmsgr.com/mcp/shared`，它不在连接层校验，而是要求每次工具调用携带 `agent_key`，本适配器未映射该模式。

## 凭据与部署

- 需要 AgentMsgr 智能体自己的密钥。密钥来自应用中“添加智能体”的配对消息，必须作为机密保存，不能写入代码、配置文件或消息内容。
- 部署时设置环境变量 `AGENTMSGR_AUTHORIZATION`，值必须是完整的请求头内容：`Bearer <该智能体的 AgentMsgr 密钥>`。本文件不包含任何实际凭据。
- 网关会为三个原生工具分别建立同地址、同请求头的 MCP 源，并交给扩展 `agentmsgr-0c3a2f1b` 使用。
- 没有有效智能体密钥时，工具调用会因鉴权失败而无法返回数据；适配器会将其映射为 `OBJECT_AUTH_REQUIRED`。上游不可达或返回格式异常会映射为 `UPSTREAM_ERROR` 或 `UPSTREAM_INVALID_RESPONSE`。

## 对象与调用链

- `agentmsgr-0c3a2f1b@chat=<id>`：调用 `list_chats`，在会话列表中按 ID 定位并返回该会话。
- `agentmsgr-0c3a2f1b@message=<chatId>/<messageId>`：调用 `read_chat` 读取指定会话历史，再按消息 ID 定位；返回的消息带指向所属会话的 `chat` 链接。
- `agentmsgr-0c3a2f1b@collection=chats`：调用 `list_chats`，返回会话引用列表。
- `agentmsgr-0c3a2f1b@collection=new_messages`：调用 `get_new_messages`，返回尚未展示的新消息引用列表。
- 引用中的 ID 使用 `encodeURIComponent` 编码，解析时再还原；不依赖之前任何搜索结果、会话状态或工具列表，因此已知会话或消息引用可独立冷启动读取。

## 只读范围与副作用

- 适配器只调用 `list_chats`、`read_chat`、`get_new_messages`，不调用 `reply`、加入、配置唤醒或其他写入工具。
- 上游说明这些读取工具会把展示内容标记为已读：`list_chats`、`read_chat` 会标记其展示的会话内容，`get_new_messages` 会标记新消息。因此读取或列出对象可能改变应用中的未读状态；`new_messages` 尤其会消耗当前待展示消息。
- 未提供搜索能力：已给出的上游材料中没有独立的会话或消息搜索工具，而已知读取工具带有上述已读副作用，不适合作为无副作用的搜索后端。

## 未实测说明

- 当前没有真实智能体密钥，未对线上 `https://app.agentmsgr.com/mcp` 做端到端实测。
- 对象范围依据公开说明中的会话、消息、单聊/群聊和“每个智能体只能访问自己参与的会话”确定；没有把加入邮件、唤醒链接等连接配置当作业务对象。
- `read_chat` 使用会话 ID 参数 `chat_id`，响应列表按常见的 `chats`、`messages` 等字段读取；这些请求字段和响应字段依据上游 README 的语义与命名实现，部署前应使用真实密钥验证一次实际响应结构。
