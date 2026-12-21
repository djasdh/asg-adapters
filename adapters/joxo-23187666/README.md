# joxo-23187666

Joxo MCP 的 ASG 单源适配器。上游地址为 `https://joxo.ai/api/mcp`，本适配器只做只读访问，不创建、认领、完成、暂停或删除任务，也不发送消息。

## 业务输入

- `joxo-23187666@project=current`：读取当前已连接 Joxo 项目的上下文。
- `joxo-23187666@tasks`：读取当前项目的任务集合，返回 `data.items` 引用记录。
- `joxo-23187666@task=<id-or-unique-prefix>`：读取指定任务。`<id>` 可为完整任务 ID，或至少 8 位且在当前任务列表中唯一的 ID 前缀。
- 搜索查询：按任务 ID、标题、说明、详情和状态中的关键词查找任务；多个词按全部命中处理。

## 业务输出

- `project`：`data` 为 `get_context` 返回的 JSON 对象，另提供 `links.tasks`。
- `collection`：`data.items` 为 `{ ref, text }` 数组，每个 `ref` 都指向当前任务列表中的真实任务 ID；不生成无法解析的引用。
- `task`：`data` 为从 `list_tasks` 中定位到的原始任务对象，另提供 `links.project`。
- 搜索：返回 `{ ok, latencyMs, results }`，每个结果包含任务 `ref` 和单行 `text`；失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具及转换

- `get_context`：无参数调用，将返回的 JSON 对象作为 `project` 数据。
- `list_tasks`：无参数调用，用于任务集合、任务详情定位和搜索候选读取；接受数组、`{ tasks: [...] }` 或 `{ items: [...] }` 形式的结果，并校验任务记录具有非空 `id`。
- 单任务读取先调用 `list_tasks`，再在适配器内按完整 ID 或唯一前缀精确筛选；不是把上游的“取第一项”当作指定任务。
- 上游返回 MCP `isError`、非 JSON 内容或结构不符合预期时抛错；疑似认证、未连接或未配对错误映射为 `OBJECT_AUTH_REQUIRED`，任务不存在为 `OBJECT_NOT_FOUND`，前缀不唯一为 `OBJECT_INVALID_REF`。
- 仅暴露读能力。证据中没有可用的团队聊天读取工具；`send_message`、`tell_people` 等是写入工具，`team_view` 属于本机 `joxo mcp --if-paired --channel-only` 的频道工具，不能据此假设远程聊天读取能力，因此未实现 `chat` 对象。

## 部署

网关 `gateway.yaml` 已为 `list_tasks` 和 `get_context` 分别绑定远程 HTTP MCP 源，并全部加入 `extensions.joxo-23187666.mcp_sources`。搜索入口由 `search.sources` 承载，适配器只通过 `ctx.mcp.call` 访问这两个只读工具。无需 npm 包或本地 `joxo` 可执行文件；上游应用和远程 MCP 的安装配置不属于本扩展包。

## 凭据要求

Joxo 是团队项目服务，读取真实项目需要用户已登录并连接到目标 Joxo 项目，且远程 MCP 会话具有该项目读取权限。材料未给出静态令牌请求头或可写入 `headers` 的凭据格式，因此网关片段没有伪造 `Authorization` 头，也没有硬编码凭据。部署时应由网关按其支持的远程 MCP 认证方式完成 Joxo 登录或 OAuth；若网关不能建立已认证会话，读取会以 `OBJECT_AUTH_REQUIRED` 或上游错误失败。

## 未实测情况

本次仅依据仓库文档、插件说明和服务器元数据实现，未取得可用的 Joxo 登录凭据，未实际请求 `https://joxo.ai/api/mcp`，也未验证 `get_context`、`list_tasks` 的完整参数 Schema、分页行为和任务对象全部字段。任务列表兼容数组、`tasks`、`items` 三种常见包装，若上游实际返回不同结构会明确报错而不是猜测数据。`task` 示例 `abcdef12` 沿用上游文档中“任务 ID 前 8 位加标题片段”的示例形态，只说明地址格式与唯一前缀定位方式；实际使用时须替换为目标项目中真实存在的任务 ID 或唯一前缀。
