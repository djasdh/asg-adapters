# Anythink 后端只读适配器

- **adapterId**：`anythink-all-in-one-backend-data-aut-b339302b`
- **平台**：Anythink（`https://anythink.cloud`，远端 MCP 为 `https://mcp.anythink.cloud/mcp`）
- **适配器身份**：`anythink-all-in-one-backend-data-aut-b339302b`，与上游平台名称分开。
- **定位**：只读访问 Anythink 项目中的工作流、文件元数据和 REST API 路由目录，不提供创建、更新、删除、触发、上传或支付等写操作。

## 一、业务输入

所有地址均使用适配器前缀 `anythink-all-in-one-backend-data-aut-b339302b@`，网关分发后 `index.mjs` 接收到 `workflow=...` 等地址体。

### 1. 项目选择参数 `project`

上游工作流、文件、API 目录工具都按项目执行，因此每个业务地址支持 `project=<项目名或项目ID>` 查询参数。

- `project` 可以是 `projects_list` 返回的项目 `name`，也可以是项目 `id`。
- 名称按不区分大小写的精确匹配处理，不接受模糊前缀或近似匹配。
- 如果有多个项目且地址未提供 `project`，直接报 `OBJECT_INVALID_REF`，不擅自取第一项。
- 如果只有一个项目且未提供 `project`，使用该唯一项目。
- 如果项目名或项目 ID 找不到，报 `OBJECT_NOT_FOUND`。
- 如果同一参数匹配多个项目，报 `OBJECT_INVALID_REF`，要求更精确的项目名或项目 ID。

### 2. 对象与集合地址

| 地址体 | 业务含义 | 关键输入 |
| --- | --- | --- |
| `workflow=<数字ID>?project=<项目>` | 读取一个指定工作流 | 工作流数字 ID、项目参数 |
| `workflows=page:1?project=<项目>` | 读取当前项目的工作流引用集合 | 项目参数 |
| `file=<数字ID>?project=<项目>` | 读取一个指定文件元数据 | 文件数字 ID、项目参数 |
| `files=page:<页码>?project=<项目>&limit=<每页数量>` | 读取当前项目的一页文件引用集合 | 项目参数、页码、每页数量（默认 20，最大 100） |
| `api=catalog?project=<项目>` | 读取当前项目 REST API 路由目录 | 项目参数 |

完整示例地址：

- `anythink-all-in-one-backend-data-aut-b339302b@workflow=31?project=production`
- `anythink-all-in-one-backend-data-aut-b339302b@workflows=page:1?project=production`
- `anythink-all-in-one-backend-data-aut-b339302b@file=12?project=production`
- `anythink-all-in-one-backend-data-aut-b339302b@files=page:1?project=production&limit=20`
- `anythink-all-in-one-backend-data-aut-b339302b@api=catalog?project=production`

示例中的 `production`、`31`、`12` 用于展示调用格式，是否存在于具体账户取决于该账户的实际项目和数据。

## 二、业务输出

### `workflow`

返回 `type: "workflow"`，`data` 为上游 `workflows_get` 返回的工作流对象，包含工作流自身信息；不额外预取任务、日志、集成凭据或其他项目对象。

### `workflows`

返回 `type: "workflows"`，`data.items` 为工作流引用记录数组，每项包含：

- `ref`：可直接冷启动读取的完整 `workflow` 地址；
- `text`：便于候选展示的标题和摘要文本。

同时返回 `data.total`。工作流列表不提供上游分页证据，因此 `links` 为空对象。

### `file`

返回 `type: "file"`，`data` 为上游 `files_get` 返回的单个文件元数据对象。不下载文件内容，也不预取文件所属实体或用户对象。

### `files`

返回 `type: "files"`，`data.items` 为文件引用记录数组，每项包含可继续读取的 `file` 地址与摘要文本；同时返回 `page`、`limit` 和 `total`。

翻页通过 `links` 提供：

- 非第一页返回 `links.prev`；
- 判断存在下一页时返回 `links.next`。

`links.prev` / `links.next` 的 `ref` 都是完整可解析地址。判断下一页时优先使用上游分页字段 `has_next_page` / `hasNextPage` 或 `total`；若上游仅返回数组且没有分页元数据，则在当前页条目数达到 `limit` 时提供下一页链接。

### `api`

返回 `type: "api"`，`data` 是上游 API 目录对象，保留 `base_url`、`org_id` 和 `routes` 等字段。`routes` 为上游返回的路由数组。该对象只暴露路由目录，不主动调用其中的任何 API，也不提供工作流 API 的直接执行能力。

## 三、上游工具及中间转换

所有上游调用均通过 `ctx.mcp.call` 完成，且只使用只读工具。

| 适配器内部绑定键 | 上游工具 | 用途 | 必要转换 |
| --- | --- | --- | --- |
| `anythink_projects_list` | `projects_list` | 解析业务参数 `project` 对应的项目内部 ID | 将调用者提供的项目名或项目 ID 精确匹配为唯一项目；多项目未指定时停止，不取首项 |
| `anythink_workflows_list` | `workflows_list` | 读取工作流集合 | 传入 `project` 和 `json: true`，解析 JSON 数组或分页包装，生成 `workflow` 引用与摘要 |
| `anythink_workflows_get` | `workflows_get` | 读取指定工作流 | 将地址中的数字工作流 ID 转为数值，并先解析项目 ID |
| `anythink_files_list` | `files_list` | 读取一页文件元数据集合 | 传入项目、页码、每页数量与 `json: true`，解析数组或分页包装并生成 `file` 引用 |
| `anythink_files_get` | `files_get` | 读取指定文件元数据 | 将地址中的数字文件 ID 转为数值，并先解析项目 ID |
| `anythink_api` | `api` | 读取项目 REST API 路由目录 | 传入项目与 `json: true`，校验响应包含 `routes` 数组或本身为路由数组 |

错误处理：

- 上游工具 `isError` 或调用异常会转换为业务错误；
- 错误文本包含未认证、登录、令牌、401、403、凭据等特征时返回 `OBJECT_AUTH_REQUIRED`；
- 其他上游错误返回 `OBJECT_UPSTREAM_ERROR`；
- 地址格式、数字 ID、项目匹配不合法返回 `OBJECT_INVALID_REF`；
- 项目不存在返回 `OBJECT_NOT_FOUND`。

不提供搜索入口：当前证据中的工作流、文件、API 目录读取都绑定具体项目，未发现可在无项目选择情况下安全执行的项目级统一搜索工具，因此 manifest 的 `provides` 为空数组，也不声明 `search_engines`。

## 四、部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，保留扩展键 `anythink-all-in-one-backend-data-aut-b339302b` 与 `mcp_sources`。
3. 为网关进程设置环境变量 `ANYTHINK_MCP_AUTHORIZATION`。
4. 启动或重载网关后，直接用完整业务地址冷启动读取；不依赖之前的列表调用、工具列表或会话状态。

`gateway.yaml` 使用远端 Streamable HTTP 传输，地址为 `https://mcp.anythink.cloud/mcp`。每个上游工具单独绑定一个 `mcp` 实例，均为 `adapter_only: true`，没有把上游工具逐个暴露为业务对象。

## 五、凭据要求

- 上游 Anythink 是登录制后端，读取项目、文件、工作流和 API 目录需要有效的 Anythink 平台/项目授权，不是匿名公开数据。
- `ANYTHINK_MCP_AUTHORIZATION` 的值应是完整的 HTTP `Authorization` 头内容，例如 `Bearer <有效令牌>`。不要将真实令牌写入仓库、README、`gateway.yaml` 或扩展包。
- 网关只从环境变量注入该头；如果部署环境通过 OAuth 流程获取令牌，应由网关或部署层把最终授权头放入该环境变量。
- 缺少凭据、令牌过期或对目标项目无权限时，适配器返回 `OBJECT_AUTH_REQUIRED` 或上游错误，不会伪造空数据。

## 六、未实测情况

- 本次未连接 `https://mcp.anythink.cloud/mcp`，未使用真实凭据执行在线调用。
- 工具名 `projects_list`、`workflows_list`、`workflows_get`、`files_list`、`files_get`、`api` 及 `project`、`json`、`id`、`page`、`limit` 参数，是依据上游 CLI 命令模型、已有 MCP 工具源码和项目选择约定实现的；公开托管工具面可能随上游版本变化，需在目标网关版本上复核。
- 上游命令工具的 JSON 输出可能是纯数组或分页包装对象，代码对常见两种结构做了兼容，但未对真实响应做在线验证。
- `api` 工具名依据上游 `api` 命令及 `api list` 源码实现，若部署的上游工具面将其命名为其他名称，需要按实际工具面调整绑定，不应在运行时猜测。
- `files_list` 的分页字段可能因上游返回结构不同而存在差异；已兼容 `has_next_page`、`hasNextPage`、`total` 和满页推断，但未实测真实翻页边界。
- 示例地址中的项目名与数字 ID 只是格式示例，不保证在任何账户中存在。
