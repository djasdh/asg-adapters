# uier-6761a5b0 适配器说明

本扩展包以只读方式封装 uier 的 MCP 能力，对外提供证明文件（`file`）与反馈线程（`thread`）两类业务对象，以及它们的有界集合（`files`、`threads`）。所有业务读取只通过 `ctx.mcp.call` 调用上游只读工具完成，不写数据库、不调用上游写工具。

## 一、业务对象与 ref

| 对象 type | ref 格式 | 说明 |
| --- | --- | --- |
| `file` | `uier-6761a5b0@file=<projectId>/<assetId>` | 读取指定已发布证明文件。 |
| `files` | `uier-6761a5b0@files=<projectId>[?cursor=<cursor>]` | 读取该项目的一页证明文件集合。 |
| `thread` | `uier-6761a5b0@thread=<projectId>/<assetId>/<threadId>` | 读取指定文件上的一条反馈线程。 |
| `threads` | `uier-6761a5b0@threads=<projectId>/<assetId>[?cursor=<cursor>]` | 读取该文件的一页反馈线程集合。 |

路径分量会做 URL 编码；游标通过查询参数 `cursor` 传入，由 `URLSearchParams` 解码。传入未知地址、缺少路径分量或格式不合法时抛出 `OBJECT_INVALID_REF`；上游/本地查找不到目标时抛出 `OBJECT_NOT_FOUND`；上游要求认证或拒绝认证时抛出 `OBJECT_AUTH_REQUIRED`；其它上游异常抛出 `OBJECT_UPSTREAM_ERROR`。

示例中的 `project_example`、`asset_example`、`thread_example` 只表示可解析的地址格式，不是真实业务 ID；实际读取需替换为当前连接有权访问的 uier 项目、证明文件和线程 ID。

## 二、业务输入与输出

### 1. 读取 `file`

- 输入：`file=<projectId>/<assetId>`。
- 输出：`type` 为 `file`，`data` 为上游 `list_proof_files` 返回的对应文件条目原始对象。
- `links.threads`：指向 `threads=<projectId>/<assetId>`，需要时再读取该文件的反馈线程，不预取。
- 冷启动：不依赖之前的搜索或会话，直接按 `projectId` 分页调用上游 `list_proof_files`，在返回条目中精确匹配 `assetId`。

### 2. 读取 `files`

- 输入：`files=<projectId>` 或 `files=<projectId>?cursor=<cursor>`。
- 输出：`type` 为 `files`，`data.items` 为 `file` 引用记录数组（`{ ref, text }`），`data.nextCursor` 保留上游下一页游标。
- `links.next`：当上游返回 `nextCursor` 时，给出带该游标的下一页集合引用。
- 不预取下一页，不伪造条目；条目缺少可用文件标识时直接报错。

### 3. 读取 `thread`

- 输入：`thread=<projectId>/<assetId>/<threadId>`。
- 输出：`type` 为 `thread`，`data` 为上游 `list_proof_threads` 返回的对应线程条目原始对象。线程内嵌的讨论/回复作为该线程数据的一部分返回，不另行建立独立对象。
- `links.file`：指向所属 `file`；`links.threads`：指向该文件的线程集合。
- 冷启动：直接按 `projectId` 与 `assetId` 分页调用上游 `list_proof_threads`，并带 `archive: "all"` 以覆盖已归档线程，在返回条目中精确匹配 `threadId`。

### 4. 读取 `threads`

- 输入：`threads=<projectId>/<assetId>` 或 `threads=<projectId>/<assetId>?cursor=<cursor>`。
- 输出：`type` 为 `threads`，`data.items` 为 `thread` 引用记录数组（`{ ref, text }`），`data.nextCursor` 保留上游下一页游标。
- `links.file`：指向所属 `file`；`links.next`：上游返回 `nextCursor` 时给出下一页引用。
- 使用上游默认归档过滤（未传 `archive`），即不列出已归档线程；读取指定 `thread` 时则使用 `archive: "all"` 保证已归档线程仍可按已知 ref 冷启动定位。
- 上游只返回向前的 `nextCursor`，且游标为不透明值，无法反推上一页游标，因此未生成 `links.prev`。

## 三、上游工具与中间转换

| 私有绑定键 | 上游工具 | 用途 | 关键参数 |
| --- | --- | --- | --- |
| `uier_list_proof_files` | `list_proof_files` | 定位单个 `file`，或列举 `files` 一页 | `projectId`，可选 `cursor` |
| `uier_list_proof_threads` | `list_proof_threads` | 定位单个 `thread`，或列举 `threads` 一页 | `projectId`、`assetId`，可选 `cursor`；单个线程定位时 `archive: "all"` |

中间转换全部在 `index.mjs` 内完成：解析业务 ref 得到 `projectId`/`assetId`/`threadId`；把游标编码进 ref 的查询参数并在解析时还原；调用上游读取结果；从 `structuredContent` 优先取值，否则解析首个文本内容；检查 `isError` 并映射认证、不存在等错误；将列表条目转换为稳定的业务引用；为单对象和集合补充关联 `links`。

未使用 `list_projects`、`list_feedback_labels`、`list_feedback_events` 等其它节选中出现的工具：本适配器的业务对象不要求项目列表、标签或事件订阅，且没有证据表明它们能按业务对象标识直接读取上述 file/thread。

## 四、搜索与未实现能力说明

- 未声明 `provides: ["search"]`，也未导出 search engine。节选中可用于列出文件的 `list_proof_files`、列出线程的 `list_proof_threads` 均只有分页/归档等参数，没有查询检索参数；`list_projects` 也只提供分页与工作区过滤。不把分页列表伪装成搜索。
- 未单独声明 `comment` 对象：节选中没有出现按评论/回复 ID 独立读取的工具；证据显示反馈讨论附着于线程。需要评论内容时读取 `thread`，其 `data` 中保留上游线程原始结构。
- 未实现任何写操作；上游描述中的回复、分配、状态修改、创建令牌、上传证明等工具均未绑定。

## 五、部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 按 ASG V1 扩展包结构放置，插件入口为 `index.mjs`，运行在声明的 `services: ["mcp"]` 环境。
2. 将 `gateway.yaml` 中的 `search.sources` 两个私有源与 `extensions.uier-6761a5b0.mcp_sources` 合并到网关配置；扩展键必须保持 `uier-6761a5b0` 原样，两个源均为 `adapter_only: true` 的私有绑定。
3. 远端传输为 streamable-http：`https://uier.io/api/mcp`，超时 30 秒，不需要本地 `npx` 包。网关需要支持 `type: http` 的 MCP 传输以及 `env:NAME` 头部占位替换。
4. 本包不包含依赖，`index.mjs` 只使用标准 JavaScript 与全局 `URLSearchParams`，需要支持 ESM 的 Node.js 运行时。

## 六、凭据要求

- 上游 MCP 需要认证。节选代码中的 `authenticateMcp`、`McpAuthenticationError` 与 `list_projects` 对 `identity` 的要求表明未认证调用不能读取业务数据；uier 同时提供 OAuth 与访问令牌（站点文档说明可在 Account → Coding agents/Access tokens 创建只读访问令牌）。
- 本包采用访问令牌方式，通过网关环境变量 `UIER_MCP_TOKEN` 提供。`gateway.yaml` 中 `Authorization` 的值是占位符 `env:UIER_MCP_TOKEN`，部署时由环境注入实际值，且该值应为完整的认证头内容（通常为 `Bearer <访问令牌>`，具体取决于网关是否自动补 `Bearer`）。
- 令牌至少需要能读取证明及相关反馈的权限（节选中 `list_proof_files` 要求 `proofs:read` 或 `proofs:upload`，`list_proof_threads` 要求 `proofs:read`）；建议使用只读范围，不要使用会泄露的写入令牌。
- README 与配置中不包含任何实际凭据或令牌。

## 七、未实测情况

- 未使用真实 uier 账号或访问令牌进行联调，因此没有验证真实网关上的 OAuth/访问令牌握手、实际项目 ID 格式、单页真实返回结构以及 `list_proof_files`/`list_proof_threads` 返回条目的全部字段名。
- 上游结果解析对字段名做了保守兼容：列表优先读取 `items`，线程列表额外兼容 `threads`，文件列表额外兼容 `assets`、`files`；文件标识兼容 `id`、`assetId`、`proofAssetId`，线程标识兼容 `id`、`threadId`、`commentId`、`feedbackId`。若真实上游响应与上述结构均不匹配，适配器会抛出 `OBJECT_UPSTREAM_ERROR` 而不是把空结果当作对象。
- 未验证网关如何把 `env:UIER_MCP_TOKEN` 注入 `headers.Authorization`（是否补 `Bearer`），需按实际网关行为配置环境变量值。
- 示例地址中的 ID 不是实测数据；真实可读性取决于部署环境中已授权账号下的项目、证明文件和线程是否存在。
