# intern-kim-8649459b

这是 Intern Kim 工作区 MCP 服务的只读写适配器。适配器只暴露业务对象读取与一次搜索候选，不把上游工具逐个平铺给调用者，也不实现写操作。

## 业务输入与输出

| 对象 | 地址与输入 | 输出 | 上游工具与中间转换 |
| --- | --- | --- | --- |
| `email` | `intern-kim-8649459b@email=recent`，调用列表读取最近邮件 | `collection`：`data.items` 为邮件引用记录数组，每条含 `ref` 与单行摘要 | `mail_message_list({})`；从返回记录提取 `mailbox` 与 `uid`，拼成 `email=mailbox=...&uid=...` 引用，生成列表页 |
| `email` | `intern-kim-8649459b@email=mailbox=<mailbox>&uid=<uid>`，指定邮箱与 UID | 指定邮件对象，校验返回为对象后作为 `data` | `mail_message_read({mailbox, uid})`；数字 UID 转为数字，非数字保持字符串；不对上游响应做伪造填充 |
| `message` | `intern-kim-8649459b@message=search&q=<query>`，查询文本 | 内嵌消息页：`data.query` 与 `data.messages` 数组 | `message_search({query})`；上游文档未给出按消息 ID 单独读取的工具，因此不生成不可解析的消息引用，消息记录内嵌在专用对象中 |
| `message` | `intern-kim-8649459b@message=context` | `{context: ...}`，当前请求所在会话上下文 | `message_context({})` |
| `task` | `intern-kim-8649459b@task=list` | `collection`：`data.items` 为任务引用记录数组，每条含 `ref` 与单行摘要 | `task_list({})`；从记录提取 `id` 或 `taskId`，拼成 `task=<id>` 引用 |
| `task` | `intern-kim-8649459b@task=<id>`，指定任务 ID | 指定任务对象；找不到时返回 `OBJECT_NOT_FOUND` | `task_list({})` 后按 ID 精确匹配，不取近似第一项 |
| `workspace` | `intern-kim-8649459b@workspace=current` | 当前公司工作区资料对象 | `company_info_get({})` |

### 搜索能力

- 搜索运行时标识：`gateway.search:intern-kim-8649459b`，`engine.name` 为 `intern-kim-8649459b`，与 `id` 严格一致。
- 一次搜索调用 `mail_message_search({query})` 获取邮件候选，再调用 `task_list({})` 在本地按查询词过滤任务候选。
- 每个候选只返回 `ref` 与单行 `text`；邮件候选的 `ref` 可直接回到 `email=mailbox=...&uid=...`，任务候选的 `ref` 可直接回到 `task=<id>`。
- 搜索失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`，不把工具错误当作空结果或对象。
- 只读取当前上游页，不在适配器内预取关联对象或后续页；文档未给出分页游标结构和参数，因此未实现 `links.next/prev`。

## 上游工具与网关绑定

全部只读调用都通过 `ctx.mcp.call` 访问下列私有绑定，原始工具名与绑定键一一对应：

- `internkim_mail_message_list` → `mail_message_list`
- `internkim_mail_message_read` → `mail_message_read`
- `internkim_mail_message_search` → `mail_message_search`
- `internkim_message_search` → `message_search`
- `internkim_message_context` → `message_context`
- `internkim_task_list` → `task_list`
- `internkim_company_info_get` → `company_info_get`

这些绑定均声明为 `adapter_only: true`，放在 `gateway.yaml` 的 `search.sources` 中，并由 `extensions.intern-kim-8649459b.mcp_sources` 引用。

## 部署与凭据要求

- 上游是远端 Streamable HTTP MCP 服务：`https://api.intern.kim/v1/mcp`，部署环境必须允许访问该地址。
- `gateway.yaml` 的 `Authorization` 只使用环境变量占位 `env:INTERN_KIM_TOKEN`；适配器包内不保存任何实际凭据。
- 由于网关直接发送该头，`INTERN_KIM_TOKEN` 的值应为完整的 `Bearer ik_…`，其中 `ik_…` 是 InternKim 账户设置中签发的个人访问令牌。若使用支持 MCP OAuth 的客户端或网关，也可以按上游授权流程取得令牌。
- 上游服务要求已登录且属于某家公司的账号。无令牌调用会得到 `401`，未加入公司的账号会得到 `403`；这些情况下适配器会抛出带 `OBJECT_AUTH_REQUIRED` 的错误。
- 四个对象的示例地址都需要公司账号读取：`email=recent` 读取最近邮件页，`message=search&q=project` 读取消息搜索结果页，`task=list` 读取任务页，`workspace=current` 读取公司资料。上游没有匿名公开读取接口，因此没有无凭据可读取示例。

## 未实测情况

- 当前环境没有 InternKim 账号令牌，也未对 `https://api.intern.kim/v1/mcp` 发起实际请求，以上对象读取与搜索均未实测。
- 提供的材料包含技能文档与公开元数据，但没有各上游工具的完整参数 JSON Schema。实现只使用文档中出现的工具名与明确字段：`mail_message_read` 的 `mailbox`、`uid`，`message_search` 的 `query`，以及列表/查询工具的零参数或最小参数形式。
- 上游返回的记录字段采用保守归一化（例如列表数组键、任务 `id`/`taskId`、邮件 `mailbox`/`uid`）。如果真实响应使用了材料未给出的字段名或分页参数，适配器会暴露工具错误或无法定位记录，而不会编造对象或引用。
- `message` 类型未构造独立消息引用，是因为材料中没有给出按消息 ID 单独读取的工具；消息内容只作为搜索或上下文对象中的内嵌记录返回。
