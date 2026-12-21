# NextThing GTD 适配器

适配器 ID：`nextthing-gtd-ac6c265e`。上游为 NextThing GTD 托管 MCP 服务，注册表标识 `com.nextthinggtd/mcp`，地址 `https://mcp.nextthinggtd.com`，使用 Streamable HTTP。项目仓库为 `https://github.com/dmit4mit/nextthing-ai-plugins`，节选对应提交 `2f8f3f962a90b0d312bddabfdff65480348e03a5`。

## 提供的对象

- `task`：通过任务 ID 读取单个任务。地址格式为 `nextthing-gtd-ac6c265e@task=<id>`，示例中的 UUID 仅用于展示格式，不保证对应真实任务。任务搜索也返回该对象引用。
- `review`：当前周回顾快照，地址固定为 `nextthing-gtd-ac6c265e@review=current`。上游按登录用户生成快照，因此没有可枚举的历史快照引用。
- 搜索：`gateway.search:nextthing-gtd-ac6c265e` 按关键词搜索任务，并把结果转换为 `task` 引用。`recallLimit` 只用于在适配器内截断结果，最多 50 条。

没有提供 `email` 对象：节选只说明收件箱处理和任务能力，没有给出可独立读取、带稳定标识的邮件对象或对应工具证据。也没有适配创建、完成、编辑、删除、导入等写操作。

## 凭据与部署

上游使用 OAuth 2.1 动态客户端注册，没有 API Key。客户端首次使用时需要打开 NextThing 登录页授权。`gateway.yaml` 为每个原生只读工具单独绑定一个 HTTP 源，并统一从环境变量 `NEXTTHING_AUTHORIZATION` 读取请求头值；该变量应包含完整的 `Bearer <access_token>`，不是用户名密码，也不能把实际令牌写进仓库。如果运行环境不能让网关携带静态访问令牌，就需要由宿主的 MCP OAuth 能力完成授权后再注入该请求头。

网关要求以上三个源均实际存在。若只想启用部分能力，需要同时删除未使用源及 `mcp_sources` 中的对应键。

## 未实测与部署前核对

当前没有可用凭据，所有上游调用均未实测。此外，任务节选没有列出原生工具的完整名称、入参 Schema、响应结构和任务 ID 格式。清单中的 `get_task`、`search_tasks`、`weekly_review_snapshot` 及参数 `task_id`、`query` 是依据 README 功能描述和命名惯例填写的，不能视为已核实的接口契约。部署前必须对实际服务器执行 `tools/list`，核对并修正 `gateway.yaml` 中的 `tool` 以及 `index.mjs` 中的工具名和参数名、ID 字段和响应解包逻辑；否则适配器可能因工具不存在、参数不匹配或响应字段不同而失败。README 描述的 OAuth 登录流程和网关静态请求头的兼容性也需要在真实环境中验证。

适配器只读；即使部分账号需要 Premium 才能使用某些上游工具，本适配器也只涉及 README 标为免费的任务读取、任务搜索和周回顾快照能力。
