# Cronum Work 单源适配器

- 适配器 ID：`cronum-work-43f31a0f`
- 上游：Cronum Work 的 Streamable HTTP MCP 端点 `https://work.cronumstudio.com/mcp`
- 平台与适配器身份分离：平台是 Cronum Work；本包的扩展身份和引用前缀固定为 `cronum-work-43f31a0f`。
- 业务对象：`task`（任务）、`project`（项目）、`note`（笔记）。
- 业务能力：一次搜索返回候选引用；按引用直接冷启动读取一个任务、项目或笔记。

## 业务输入

### 搜索

- 查询词：必填的非空字符串。
- 可选召回上限：使用搜索运行时的 `recallLimit`，默认 20，限制在 1 到 100。
- 搜索范围：当前凭据所属账号可访问的任务、项目、笔记。
- 返回候选引用：
  - `cronum-work-43f31a0f@task=<id>`
  - `cronum-work-43f31a0f@project=<id>`
  - `cronum-work-43f31a0f@note=<id>`

### 对象读取

- 任务：`cronum-work-43f31a0f@task=<id>`
- 项目：`cronum-work-43f31a0f@project=<id>`
- 笔记：`cronum-work-43f31a0f@note=<id>`

读取只需要地址中的类型和 ID，不依赖之前的搜索结果、工具列表或会话。地址格式错误抛出 `OBJECT_INVALID_REF`；上游返回鉴权错误、未找到或其它错误时分别转换为带 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM` 的错误。

## 业务输出

### 搜索输出

成功时返回：

- `ok: true`
- `latencyMs`：本次搜索耗时，单位毫秒。
- `results`：候选数组，每项包含：
  - `ref`：可直接交给对象读取的引用。
  - `text`：单行文本，由上游对象的标题/名称与描述/内容等实际字段拼接，必要时截断到 400 字符。

搜索运行时不会返回 Markdown 列表或多行文本，避免一个候选被拆成多个候选。上游调用失败且没有任何成功来源时返回：

- `ok: false`
- `latencyMs`
- `error: { kind: "api", message: "失败原因" }`

### 对象读取输出

返回：

- `type`：`task`、`project` 或 `note`
- `data`：上游对应读取工具返回的对象原始载荷，不做字段改写。
- `links`：可选。仅当读取到的对象含有 `project_id` 且类型不是 `project` 时，提供 `links.project`，其引用可直接解析；不预取项目。

不返回页面集合，也不把列表行伪装成独立对象。项目、任务、笔记列表数据只作为搜索候选来源，不声明为额外对象类型。

## 使用的上游工具及中间转换

| 业务能力 | 网关私有 source | 上游工具 | 传入参数 | 中间转换 |
| --- | --- | --- | --- | --- |
| 读取任务 | `cronum_work_tasks_get_task` | `tasks_get_task` | `{ task_id: <id> }` | 解析 `structuredContent` 或 JSON 文本，原样返回对象，必要时生成项目链接 |
| 读取项目 | `cronum_work_projects_get_project` | `projects_get_project` | `{ project_id: <id> }` | 解析响应并原样返回对象 |
| 读取笔记 | `cronum_work_notes_get_note` | `notes_get_note` | `{ note_id: <id> }` | 解析响应，原样返回对象，必要时生成项目链接 |
| 搜索任务 | `cronum_work_tasks_search_tasks` | `tasks_search_tasks` | `{ query: <查询词> }` | 从 `tasks`、`items`、`results`、`data` 等数组包装中提取记录，生成任务引用和单行摘要 |
| 搜索笔记 | `cronum_work_notes_search_notes` | `notes_search_notes` | `{ query: <查询词> }` | 从 `notes`、`items`、`results`、`data` 等数组包装中提取记录，生成笔记引用和单行摘要 |
| 搜索项目 | `cronum_work_projects_list_projects` | `projects_list_projects` | `{}` | 上游没有项目搜索工具，先读取项目列表，再按名称、标题、描述或备注中的子串匹配查询词，生成项目引用和单行摘要 |

补充说明：

- ID 为纯十进制整数时转换为 JavaScript 数字后再传给上游；其它 ID 作为字符串传递。
- 引用中的 ID 使用 `encodeURIComponent` 编码，解析时解码。
- 上游工具名、只读属性和数量来自节选中的 `docs/directory-listing.md`。
- 节选没有包含各工具的完整 JSON Schema。当前实现按工具命名采用 `task_id`、`project_id`、`note_id` 和 `query` 参数名；若实际上游版本使用不同参数名或不同包装字段，需要在真实凭据下核对并调整。
- 项目候选必须在适配器内读取项目列表并做名称类字段匹配，因为文档列出的项目读取工具中没有 `projects_search_projects`。任务和笔记分别调用上游已有搜索工具。

## 部署

1. 将本目录中的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交给 ASG 扩展包加载器。
2. 将 `gateway.yaml` 的 `search`、`extensions` 片段合并进网关配置。`extensions` 键必须保持为 `cronum-work-43f31a0f`，不能把连字符改为下划线。
3. 为网关进程设置环境变量 `CRONUM_WORK_AUTH`。该值应包含完整的 HTTP `Authorization` 头值，即 `Bearer <Cronum Work 访问令牌>`。
4. 重启或重新加载网关，确认搜索源与扩展绑定成功。

## 凭据要求

- 该端点不是匿名公开数据源，需要 Cronum Work 账号的 MCP 访问授权。
- 可在 Cronum Work 的“Settings › Your AI › Tokens”创建令牌，然后通过 `Authorization: Bearer <令牌>` 访问 MCP；也可以通过 OAuth 连接。当前网关绑定使用静态 HTTP 头，因此部署时应使用访问令牌。
- 令牌所属账号需要启用相应的 Tasks、Projects、Notes 模块，并且其套餐必须允许助手访问相应工具。工具是否出现在上游列表中取决于这些条件。
- 不要将真实令牌写入仓库、README 或 YAML；只使用环境变量占位 `env:CRONUM_WORK_AUTH`。
- 本适配器只调用只读工具，不创建、更新、删除、分享或发送任何内容。

## 未实测情况

- 本次没有可用的 Cronum Work 令牌或已授权账号，因此没有对托管端点执行真实网络调用，也没有验证示例 ID 在真实账号中是否存在。
- 上游节选只提供了工具名称、只读/写入提示、端点地址和认证方式，没有提供每个工具的完整输入输出 Schema。`task_id`、`project_id`、`note_id`、`query` 参数名以及响应包装的兼容处理属于依据文档和工具命名实现的适配逻辑，需在真实凭据下确认。
- 未验证真实响应是否始终包含 `structuredContent`、JSON 文本或特定包装键；代码同时兼容 `structuredContent`、JSON 文本以及若干常见数组包装。若上游返回纯自然语言文本而没有可解析的 ID，搜索会按上游格式错误返回失败。
- 未验证分页。项目搜索调用一次 `projects_list_projects`，不主动翻页；如果上游该工具分页，当前适配器只覆盖本次调用返回的项目。
