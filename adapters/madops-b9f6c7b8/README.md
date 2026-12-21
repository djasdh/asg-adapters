# madOps 适配器（madops-b9f6c7b8）

## 平台与适配器身份

- 平台：madOps（上游 MCP 服务标识 `ai.mados/mados`，远端地址 `https://mcp.madops.ai`）。
- 适配器身份：`madops-b9f6c7b8`，与平台名分开；网关按首个 `@` 分发，对象地址形如 `madops-b9f6c7b8@contact=list`。

## 业务输入

适配器只暴露只读业务对象，不照搬上游工具。支持四类对象：

| 对象 type | 地址格式 | 说明 |
| --- | --- | --- |
| `agency` | `madops-b9f6c7b8@agency=<id>` 或 `madops-b9f6c7b8@agency=list` | 读取单个机构，或读取一页机构集合 |
| `contact` | `madops-b9f6c7b8@contact=<id>` 或 `madops-b9f6c7b8@contact=list` | 读取单个联系人，或读取一页联系人集合 |
| `email` | `madops-b9f6c7b8@email=<id>` 或 `madops-b9f6c7b8@email=list` | 读取单封邮件记录，或读取一页邮件集合 |
| `workflow` | `madops-b9f6c7b8@workflow=<id>` 或 `madops-b9f6c7b8@workflow=list` | 读取单个工作流，或读取一页工作流集合 |

- `<id>` 使用上游返回的真实标识；写入 `ref` 时会进行 URL 编码，读取时会解码。
- 已知对象 ID 可直接冷启动读取，不需要先搜索、列工具、依赖会话或历史对话。
- `list` 读取一页默认集合；若上游返回游标，则通过 `links.next` 的 `list:<cursor>` 地址继续翻页，由调用方决定是否继续读取。
- 未声明 `provides`，未注册搜索入口：目前证据只足以支持对象读取，不对上游搜索能力作猜测。
- 列表参数目前固定为 `limit: 20`，有游标时附加 `cursor`；此处属于尚未实测的参数约定。

## 业务输出

- 单个对象读取返回 `{ type, data }`，其中 `type` 为 `agency`、`contact`、`email` 或 `workflow`，`data` 为上游对象内容。
- 集合读取返回 `{ type, data: { items }, links? }`：
  - `data.items` 是引用记录数组，每项形如 `{ ref, text? }`，`ref` 可直接用于后续冷启动读取。
  - `links.next` 仅在响应中存在可用游标时给出。
- 上游返回 `isError`、空内容、非 JSON、缺少可寻址 ID 等情况均抛错，不把错误当成对象，也不生成无法解析的引用。
- 错误带 `code`：
  - `OBJECT_INVALID_REF`：地址无法解析、类型未知、游标或 ID 编码无效。
  - `OBJECT_NOT_FOUND`：上游明确表示不存在，或读取结果不是对象结构。
  - `OBJECT_AUTH_REQUIRED`：上游返回鉴权、禁止访问、令牌或 OAuth 相关错误。
  - `UPSTREAM_ERROR`：其他上游调用错误、响应形态无法识别、记录缺少 ID。

## 上游工具及必要的中间转换

适配器只通过 `ctx.mcp.call` 调用网关暴露的私有来源键；每个来源键在 `gateway.yaml` 中绑定一个上游原生工具。

| 业务操作 | 适配器调用键 | 上游工具 | 参数与转换 |
| --- | --- | --- | --- |
| 读取单个机构 | `madops_accounts_get` | `accounts.get` | 传入 `{ id }`，解出 `data` 或原始对象作为 `data` |
| 读取一页机构 | `madops_accounts_list` | `accounts.list` | 传入 `{ limit: 20, cursor? }`，从数组字段中提取记录并生成 `agency` 引用 |
| 读取单个联系人 | `madops_contacts_get` | `contacts.get` | 传入 `{ id }` |
| 读取一页联系人 | `madops_contacts_list` | `contacts.list` | 传入 `{ limit: 20, cursor? }` |
| 读取单封邮件 | `madops_email_log_get` | `email.log.get` | 传入 `{ id }` |
| 读取一页邮件 | `madops_email_log_list` | `email.log.list` | 传入 `{ limit: 20, cursor? }` |
| 读取单个工作流 | `madops_workflows_get` | `workflows.get` | 传入 `{ id }` |
| 读取一页工作流 | `madops_workflows_list` | `workflows.list` | 传入 `{ limit: 20, cursor? }` |

中间转换全部在 `index.mjs` 内完成：

1. 解析自定义地址，区分单个对象与集合页。
2. 调用对应来源键，兼容 `structuredContent` 与 `content[0].text` 两种 MCP 结果读取方式。
3. 若响应含对象包装 `{ data: ... }`，先取出业务数据；否则直接使用响应。
4. 集合响应从 `items`、`results`、`records`、`rows`、`contacts`、`emails`、`workflows`、`accounts` 等数组字段中取记录。
5. 记录 ID 依次检查 `id`、`uuid`、`key`、`contactId`、`emailId`、`workflowId`、`accountId`、`messageId`，生成带适配器命名的 `ref`。
6. 展示文本依次取 `name`、`title`、`subject`、`email`、`address`、`displayName`、`label`、`key`。
7. 若响应含 `nextCursor`、`next_cursor`、`cursor` 或 `next` 字符串，则生成 `links.next`，不预取下一页。

## 部署与凭据要求

- 网关片段将八个原生工具分别绑定到独立来源键，全部列入 `extensions.madops-b9f6c7b8.mcp_sources`。
- 上游为远端 Streamable HTTP MCP：`https://mcp.madops.ai`；注册信息标明需要 OAuth，适配器不内置、不硬编码任何凭据。
- 部署前需先通过 madOps 的 OAuth 流程取得访问令牌，并在网关环境中设置：
  - `MADOPS_AUTHORIZATION`：值为完整的授权头内容，例如 `Bearer <访问令牌>`。
- `gateway.yaml` 中只使用 `env:MADOPS_AUTHORIZATION` 占位；README 不包含实际令牌。
- 品牌域名或自建部署的 `https://{mados_host}/mcp` 变体未纳入当前片段，若需使用应替换 `gateway.yaml` 中每个来源的 `url`。
- 不新增依赖，`index.mjs` 为可直接运行的 ESM 单文件。

## 未实测情况

- 任务材料只给出了仓库目录树、服务注册信息与 `apps/api` 的部分源码，没有给出 madOps MCP 的工具清单与输入/输出 Schema。上表中的上游工具名按仓库注册表工具的点号命名方式（例如材料中可见的 `accounts.first-run`、`operators.invite`、`auth.invitations.accept`）整理，**尚未对真实上游执行 tools/list 或调用验证**；若真实 MCP 对外工具名不同，只需调整 `gateway.yaml` 中各来源的 `tool` 字段，适配器调用键与业务地址无需变化。
- 上述 `limit`、`cursor`、`{ id }` 参数，以及 `nextCursor`、`items` 等响应字段均为兼容式写法，真实上游字段名尚未实测。
- OAuth 令牌的获取、刷新与写入 `MADOPS_AUTHORIZATION` 由部署方完成，本次未执行联网鉴权。
- 未声明搜索能力，未实现跨对象组合、筛选、分析或导出；这些应由 Agent 取得对象或集合后在 Python 中处理。
- 未对真实账号执行任何读取，因此示例使用 `list` 地址保证地址格式可直接解析；单对象示例 ID 需由实际列表或上游返回的引用提供，未伪造具体业务 ID。
