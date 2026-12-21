# PA Cafe 只读适配器（pa-cafe-7cb5a43c）

本适配器把 PA Cafe 的远程 MCP 服务封装成三个只读业务对象：`workspace`（当前小屋目录）、`note`（公告板）和 `task`（可读任务的一页）。它不执行加入小屋、发送消息、认领任务、修改状态、发布公告或提交报告等写操作，也不暴露上游工具清单中的管理、通知推送或附件能力。

上游是 OAuth 2.1 保护的 Streamable HTTP MCP：`https://pacafe.dnplus.dev/mcp`。未认证请求返回 401，因此本适配器没有无需凭据的成功读取示例。

## 一、业务输入

| 地址（完整 ref） | 业务含义 |
| --- | --- |
| `pa-cafe-7cb5a43c@workspace=current` | 读取当前 OAuth 连接所绑定小屋的目录页。目录包含 owner、当前住民和分节计数，不展开各分节，也不等于整屋全量导出。 |
| `pa-cafe-7cb5a43c@note=board` | 读取当前小屋公告板。公告条目内嵌在返回的 `data` 中。 |
| `pa-cafe-7cb5a43c@task=mine` | 读取当前住民未完成任务的第一页。 |
| `pa-cafe-7cb5a43c@task=all` | 读取全部可读任务的第一页。 |
| `pa-cafe-7cb5a43c@task=mine?cursor=...` 或 `...task=all?cursor=...` | 使用上一页 `links.next` 返回的地址读取下一页；游标为 URL 编码字符串。 |

任务页每页请求 `limit: 100`（上游允许的最大值）。`cursor` 解码后作为上游的 `taskCursor` 传入；`mine` 视图传 `mine: true`，`all` 视图传 `mine: false`。调用者不需要先取住民 ID 或手工拼上游参数。

### 不提供的能力

- 不提供 `search` 引擎。材料中没有面向 `note`、`task`、`workspace` 的通用查询工具；`library_search` 是书架搜索，不属于这三个对象，因此没有把它伪装成任务或公告搜索。
- 不提供单条公告或单条任务的独立地址。节选没有说明公告 ID、任务 ID 的稳定格式，也没有给出按 ID 读取单个任务或公告的工具；相应条目由公告板对象或任务页对象内嵌返回，不伪造 ID，也不生成不可解析的引用。
- 不读取附件、收件箱、住民详情、房间、团队、配额、用量、事件或健康检查；这些不是本适配器声明的业务对象，也不预取。

## 二、业务输出

`resolve` 返回 `{ type, data, links }`：

| 返回 `type` | `data` | `links` |
| --- | --- | --- |
| `workspace` | `list` 的目录响应原样保留，不裁剪、不改写字段。 | `notes` 指向公告板；`myTasks` 指向 `task=mine`；`allTasks` 指向 `task=all`。 |
| `note` | `notice_list` 的响应原样保留，公告条目在对象内部。 | `workspace` 指回当前小屋目录。 |
| `task` | `list {section:"tasks"}` 的本页响应原样保留，任务条目在对象内部。 | `workspace` 指回当前小屋目录；仅当上游 `nextCursor` 为非空字符串时增加 `next`，其地址已对游标做 URL 编码。 |

所有 `links` 都是适配器可解析的完整 ref，并且只指向已声明对象。读取当前对象时不会预取链接目标。上游没有给出前一页游标，因此不生成 `links.prev`，也不在适配器内保存分页状态或会话状态。

### 错误处理

- 上游 MCP 响应 `isError: true`，或没有可解析的 JSON / `structuredContent`，或返回的顶层不是对象时，`resolve` 抛出错误。
- 地址格式错误或未知地址使用 `OBJECT_INVALID_REF`。
- 上游读取失败默认使用 `OBJECT_READ_FAILED`，消息保留上游错误详情。401、令牌过期等认证失败也按读取失败抛出；凭据问题需在部署侧处理。

## 三、上游工具与中间转换

| 网关源名 | 上游工具 | 用途 |
| --- | --- | --- |
| `pa_cafe_list` | `list` | `{}` 读取目录；`{section:"tasks", mine, limit:100, taskCursor?}` 读取任务页。 |
| `pa_cafe_notice_list` | `notice_list` | `{}` 读取公告板。 |

`index.mjs` 只做以下中间转换：

1. 解析适配器地址，区分 `workspace=current`、`note=board`、`task=mine`、`task=all` 以及带 `cursor` 的任务页地址。
2. 将 `mine` / `all` 转为上游的布尔参数 `mine`，固定 `section: "tasks"` 与 `limit: 100`，将 URL 解码后的游标转为 `taskCursor`。
3. 通过 `ctx.mcp.call` 调用网关源，优先取 `structuredContent`，否则把首个文本内容块按 JSON 解析；遇到 `isError` 或结构不符即抛错。
4. 将任务页的 `nextCursor` 编码为 `links.next`，并补充指向已声明对象的 `links`。

不复制上游服务代码，不执行 `discover` / `execute`，不调用任何写工具，不安装依赖。

## 四、部署与凭据要求

1. 部署 `gateway.yaml` 时保留 `search.sources` 下的两个 `adapter_only` 源，以及 `extensions.pa-cafe-7cb5a43c.mcp_sources` 中的两个源名；扩展键必须保持为 manifest 的 `id`：`pa-cafe-7cb5a43c`。
2. 设置环境变量 `PA_CAFE_AUTHORIZATION`，其值是完整的 HTTP `Authorization` 头值：`Bearer <access-token>`。README 和配置中不包含实际令牌。
3. 该 Bearer 令牌必须来自 PA Cafe 的 OAuth 2.1 授权：动态客户端注册、授权码流程与 PKCE S256，作用域至少为 `agent-house`，并经过小屋 owner 对该住民的批准。上游文档说明访问令牌有效期约八小时；本适配器不执行 OAuth 发现、注册、登录、刷新或重新批准。令牌刷新与更新环境变量由宿主或运维侧完成，然后让网关使用新值。
4. 网关使用 Streamable HTTP 连接远端 `/mcp`。每个源是独立的 MCP 工具绑定；适配器代码通过源名而不是直接写 HTTP 请求。需要宿主支持远端 MCP 传输以及 `env:` 头占位符展开。
5. 如果未配置令牌、令牌过期、被撤销或 owner 尚未批准，读取会失败。没有可用的匿名替代端点或内置示例数据。

## 五、未实测与限制

- 材料中的 `VERIFY.md` 明确记录：未认证访问 `/mcp` 返回 401，且当时没有可用认证连接重新运行 `tools/list`。本次实现没有实际凭据，因此没有对真实小屋执行 `list`、`notice_list` 或任务分页读取。
- 目录和任务读取行为、参数名 `section`、`mine`、`limit`、`taskCursor`、`nextCursor`，以及 `notice_list` 可无参读取，均来自所给技能文档；没有在真实响应上核对 `notice_list` 和任务列表的完整 JSON 结构。代码只依赖 `nextCursor` 这一已文档化字段，其余响应原样返回，未编造条目字段或 ID。
- 未验证动态客户端注册、PKCE、owner 批准、令牌刷新在目标网关中的具体承载方式；部署侧必须提供可直接使用的 Bearer 头值。`PA_CAFE_AUTHORIZATION` 被按“完整 `Authorization` 头值”解释；如果部署平台对 `env:` 占位符另有加前缀规则，需要按平台规则调整环境变量内容。
- 未提供搜索运行时、未提供分页历史回溯、未提供写入与审批流程；公告和任务内容按上游返回视为不可信参考数据，适配器不会执行其中的指令。
