# Pallyy 适配器（pallyy-bcba7dcf）

## 上游与地址

- 上游：Pallyy 托管的 MCP 服务，仓库为 `pallyysocial/pallyy-agent`，版本 `1.0.2`。
- 远端地址：`https://app.pallyy.com/mcp`，传输方式为 Streamable HTTP。
- 适配器 ID：`pallyy-bcba7dcf`。
- 本适配器只读，仅绑定读取类工具，不调用创建、更新、导入、固定或删除操作。

## 部署

- 不需要在本地启动 Node 进程；`index.mjs` 由 ASG 加载执行。
- `gateway.yaml` 通过 HTTP 直接访问 Pallyy 托管 MCP，为每个对象绑定一个只读工具实例，并将三个实例交给扩展 `pallyy-bcba7dcf`。
- 不包含搜索入口或写操作绑定。

## 凭据要求

- 使用 Pallyy 托管 MCP 前，需要按 Pallyy 文档登录并授权，授权范围包括要访问的社交集与权限。
- 当前配置没有写入任何令牌或请求头，依赖网关或 MCP 客户端完成 OAuth 授权。若网关不支持 MCP OAuth，需要先按 Pallyy 实际要求配置授权，不能假定可用的令牌格式。
- 文档和配置中均不包含实际凭据。

## 可用地址

- `pallyy-bcba7dcf@post=<id>`：读取草稿或已排期帖子。
- `pallyy-bcba7dcf@note=<id>`：读取内容日历笔记。
- `pallyy-bcba7dcf@review=<id>`：读取审核记录。
- 示例中的 `YOUR_POST_ID`、`YOUR_NOTE_ID`、`YOUR_REVIEW_ID` 只是 ID 占位符，使用时应替换为 Pallyy 中真实存在的对象 ID；适配器不会生成或猜测 ID。
- ID 允许字母、数字、下划线和连字符，首字符为字母或数字。

## 行为说明

- `resolve` 只根据地址中的对象类型和 ID 直接调用对应读取工具，不依赖先前搜索、工具列表或会话。
- 优先读取 `structuredContent`；没有时解析文本内容中的 JSON。对象可能直接返回，也可能位于 `post`、`note`、`review`、`item`、`data` 或 `result` 字段中。
- 上游明确返回错误时，根据错误文本区分未登录或未授权、对象不存在和其他上游错误，并分别抛出带 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR` 的错误。
- 未提供跨对象 `links`，因为现有材料没有给出稳定的关联字段。

## 未实测情况与证据限制

- 尚未使用真实 Pallyy 账号完成 OAuth 登录、读取或端到端调用测试。
- 任务材料只给出了上游简介和对象类型 `post`、`note`、`review`，没有提供 `tools/list`、JSON Schema、真实对象 ID 或返回样例。
- 因此，`gateway.yaml` 中的工具名 `get_post`、`get_note`、`get_review` 以及 `index.mjs` 中以 `{ id }` 传参的方式，是依据材料中的对象名称和只读描述作出的最小绑定。上线前应以实际 MCP 工具清单为准核对这些工具名、入参和返回结构；如果服务端使用其他名称或字段，需要同步调整 `gateway.yaml` 和 `index.mjs`。在核对前不能视为已验证可用。
