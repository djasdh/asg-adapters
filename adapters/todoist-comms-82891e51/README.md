# Todoist Comms 适配器

- 适配器 ID：`todoist-comms-82891e51`
- 上游：Todoist Comms MCP（`@todoist/comms-mcp` 16.1.0，仓库 `todoist/comms-mcp`，修订 `a76dc42994c588fbea18ac1aabb6fa0bb7c8adcc`）
- 托管地址：`https://ai.todoist.net/mcp/comms`（Streamable HTTP）
- 本地包启动：`npx -y @todoist/comms-mcp@16.1.0`

## 对象与能力

- `todoist-comms-82891e51@inbox`：读取收件箱，返回 `thread` 与 `conversation` 引用。
- `todoist-comms-82891e51@thread=<id>`：读取线程，`latest` 表示当前收件箱最新线程。
- `todoist-comms-82891e51@conversation=<id>`：读取会话，`latest` 表示当前收件箱最新会话。
- 搜索：`gateway.search:todoist-comms-82891e51` 在当前收件箱的线程与会话中按关键词匹配，返回可解析引用。

`<id>` 必须来自 `inbox` 或搜索结果中的真实值。适配器不会伪造 ID；`latest` 只是对当前收件箱首条同类记录的别名。

## 凭据与部署

`gateway.yaml` 使用本地 stdio 方式启动固定版本 npm 包，需要环境变量 `COMMS_API_KEY`。该值是 Todoist API token，可在 Todoist 的“设置 → 集成 → 开发者”中获取；不要写入仓库。`gateway.yaml` 中只使用 `env:COMMS_API_KEY` 占位，不包含实际凭据。Node.js 需为 24 或更高版本，npm 需为 11 或更高版本。

也可以把来源改为托管地址 `https://ai.todoist.net/mcp/comms`，但需要在支持 MCP OAuth 的客户端中登录 Todoist 账号并完成授权；仅配置 URL 不会自动完成登录。非生产环境可在 stdio 环境中额外设置 `COMMS_BASE_URL`。

## 实现边界与未实测说明

- 本适配器只读，只调用 `fetchInbox`、`loadThread`、`loadConversation`，不调用回复、归档、删除、更新等写操作。
- 提供的节选只有工具名称与说明，没有输入/输出 Schema，因此未进行联网实测。`fetchInbox` 以空参数调用；`loadThread` 使用 `threadId`，`loadConversation` 使用 `conversationId`，这两个参数名按常见命名推断，未经 Schema 验证。
- 收件箱响应会兼容数组、`threads`/`conversations`、`items`/`results`/`rows` 以及 `data`/`inbox`/`result` 包裹形式；若上游实际结构不在这些形式中，会返回解析错误而不是伪造对象。
- 线程和会话详情读取失败时，如果该记录来自收件箱，则回退为收件箱中的真实摘要；不在收件箱中的 ID 若无法通过详情工具读取，会返回 `OBJECT_NOT_FOUND`，鉴权失败会返回 `OBJECT_AUTH_REQUIRED`。
- 搜索不是上游 `searchContent`：它在当前 `fetchInbox` 返回的收件箱内容上做本地关键词过滤，因此不覆盖工作区频道中的全部线程，也不处理上游分页。
- 未使用 OAuth 托管地址进行实测，也未验证实际账号下的响应字段、ID 格式或分页行为。
