# Qlane 单源适配器（qlane-29f8a004）

## 概述

本适配器只读访问 Qlane MCP（`https://mcp.qlane.ai/mcp`），对外提供三类业务对象和一种项目搜索能力：

| 对象/能力 | 业务含义 | 上游依据 |
| --- | --- | --- |
| `project` | 一个 Qlane 项目 | `list_projects` 定位项目 ID，`get_project` 读取 |
| `pull-request` | 某仓库某个 PR 在 Qlane 中的测试运行列表 | `resolve_project` 定位唯一项目，`list_test_sessions` 读取并按仓库过滤 |
| `answer` | Qlane 对某 PR 记录的 QA 结论汇总 | `resolve_project` 定位唯一项目，`list_defects` 读取 |
| `gateway.search:qlane` | 按项目名或 `owner/repo` 搜索项目候选 | `list_projects`、必要时 `resolve_project` |

上游材料没有名为 `answer` 的工具。这里的 `answer` 映射为 Qlane 对 PR 记录的发现汇总，即 `list_defects` 返回的计划、缺陷、运行和未计划数量；它不是单条测试结果，也不代替逐条证据读取。

本适配器不调用任何写入或启动类工具，不创建项目、测试目标或计划。

## 业务输入

### 对象地址

- 项目：`qlane-29f8a004@project=<项目名称>`
  - `<项目名称>` 需要 URL 编码，例如空格写作 `%20`。
  - 适配器先用 `list_projects` 按名称精确匹配项目，再把得到的项目 ID 传给 `get_project`。
  - 调用者不需要先取得内部项目 ID。
- Pull Request：`qlane-29f8a004@pull-request=<owner>/<repo>#<number>`
  - `<owner>`、`<repo>` 只允许字母、数字、下划线、点和连字符；`<number>` 为正整数。
  - 适配器先用 `resolve_project` 把 `owner/repo` 解析成唯一项目，再用项目 ID 和 PR 号调用 `list_test_sessions`。
- QA 结论：`qlane-29f8a004@answer=<owner>/<repo>#<number>`
  - 项目解析方式与 `pull-request` 相同。
  - 解析出项目后调用 `list_defects`，参数为项目 ID、`owner/repo` 和 PR 号。

### 搜索

搜索运行时接收查询文本和 `options.recallLimit`。查询可以是用空格分隔的项目名称关键词，也可以直接是 `owner/repo`。搜索只返回候选，不自动选定项目。

### 明确的业务参数与不自动选择

- `pull-request` 和 `answer` 的仓库如果通过 `resolve_project` 对应多个项目，适配器抛出 `OBJECT_AMBIGUOUS`，不会取第一项。
- 项目名称对应多个不同项目 ID 时同样抛出 `OBJECT_AMBIGUOUS`。
- 仓库没有匹配项目时抛出 `OBJECT_NOT_FOUND`，不会改用近似项目。
- 搜索结果中名称重复的项目会被跳过，避免生成有歧义的 `project=<name>` 引用。

## 业务输出

### `project`

`data` 是 `get_project` 返回的原始对象，保留上游字段，至少包含项目 `id`、`name`（若上游提供）。

### `pull-request`

`data` 包含：

- `project`：解析得到的 `{ id, name }`；
- `repository`：`owner/repo`；
- `pullRequestNumber`：PR 号；
- `sessions`：`repoFullName` 与仓库大小写不敏感相等的运行；
- `unmatchedSessions`：没有 `repoFullName`、无法与仓库匹配的运行，不静默丢弃；
- `otherRepositorySessionCount`：属于其他仓库、被排除的运行数量。

顶层 `links.answer` 指向同一仓库和 PR 号的 `answer` 对象。适配器不会顺便读取缺陷汇总。

### `answer`

`data` 是 `list_defects` 的返回对象，并补入解析得到的 `project`、`repository` 和 `pullRequestNumber`。上游的 `planFound`、`runsNotYetPlanned`、计划、缺陷和运行字段均保留。

顶层 `links.pull_request` 指向同一仓库和 PR 号的 `pull-request` 对象。适配器不会顺便读取测试运行或逐条结果。

### 搜索

成功时返回：

```text
{ ok: true, latencyMs, results: [{ ref, text }] }
```

`text` 为单行摘要，包含项目名称、项目 ID 和可用的项目描述。失败时返回：

```text
{ ok: false, latencyMs, error: { kind: "api", message: "失败原因" } }
```

### 错误码

- `OBJECT_INVALID_REF`：地址格式错误、项目名称编码错误或项目名称为空。
- `OBJECT_NOT_FOUND`：项目或仓库匹配不存在，或上游返回 not found。
- `OBJECT_AMBIGUOUS`：仓库或项目名称对应多个项目，无法唯一确定。
- `OBJECT_AUTH_REQUIRED`：上游要求登录、认证失效或返回 401。
- `OBJECT_FORBIDDEN`：上游返回 403 或组织策略拒绝。
- `UPSTREAM_ERROR`：其他上游错误、空响应或非 JSON 响应。

## 上游工具与中间转换

| 私有绑定 | 上游工具 | 调用参数 | 用途与转换 |
| --- | --- | --- | --- |
| `qlane_list_projects` | `list_projects` | `{}` | 搜索时列出候选；项目对象按名称精确查找 ID。 |
| `qlane_get_project` | `get_project` | `{ projectId }` | 读取项目对象。 |
| `qlane_resolve_project` | `resolve_project` | `{ repository: "owner/repo" }` | 把仓库解析为项目；按项目 ID 去重，只有一个项目才继续。 |
| `qlane_list_test_sessions` | `list_test_sessions` | `{ projectId, pullRequestNumber }` | 读取 PR 的测试运行，按 `repoFullName` 与仓库匹配后分为匹配、无法匹配和其他仓库三类。 |
| `qlane_list_defects` | `list_defects` | `{ projectId, repository, pullRequestNumber }` | 读取 PR 的缺陷汇总，作为 `answer` 的数据。 |

响应解析优先使用 MCP 的 `structuredContent`；没有时读取文本内容中的 JSON。列表字段兼容上游常见的 `projects`、`matches`、`results`、`items`、`sessions`、`testSessions`、`runs` 包装名；项目 ID 兼容 `projectId`、嵌套的 `project.id` 和 `id`。这些兼容只处理包装层，不构造上游数据。

`get_test_result` 未绑定为独立对象：材料只给出其 `testResultId` 参数，没有给出可冷启动的 ID 格式或真实示例，因此没有把内部结果 ID 暴露成对象地址。`answer` 中若含缺陷或运行的 `testResultId`，当前适配器不会自动读取其证据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展包目录。
2. 网关加载清单 `id: qlane-29f8a004`，入口为 `index.mjs`。
3. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并进网关配置；扩展键必须保持 `qlane-29f8a004`。
4. 为网关进程设置环境变量 `QLANE_MCP_TOKEN`，其值为可用的 Qlane MCP Bearer 访问令牌。仓库和配置中不包含任何实际凭据。

## 凭据与账号要求

- Qlane MCP 需要 Qlane 账号，并在首次使用时完成 OAuth 登录和选择组织。适配器本身不执行交互式登录。
- 网关的 HTTP 源只配置了 `Authorization: env:QLANE_MCP_TOKEN`。部署方需要把有效的 Bearer 令牌放入该环境变量；如果令牌过期、未登录或组织策略不允许当前连接，上游会拒绝请求，适配器会返回认证或禁止错误。
- 如果部署环境的网关无法提供静态 Bearer 令牌，或无法完成 Qlane 的 OAuth 流程，则本适配器不能直接工作，需要由网关侧先完成认证并注入令牌。
- 服务端按登录时选择的组织把请求路由到对应区域；适配器不需要也不能选择 EU/US 区域。要切换组织，需要重新认证并更换令牌。
- 组织策略可能拒绝除 `resolve_project` 和 `list_projects` 之外的工具；此时相关对象读取会返回 `OBJECT_FORBIDDEN`，不应重试。

## 限制与未实测情况

- 未在真实 Qlane 账号下执行联调。材料没有提供工具级输入 Schema 和真实响应样例，工具参数名依据仓库文档中的 `projectId`、`pullRequestNumber`、`repository` 等表述实现，响应包装采用有限兼容解析。
- 清单中的示例地址（如 `project=my-app`、`pull-request=acme/demo#1`、`answer=acme/demo#1`）只展示可解析的地址格式，不代表任何真实租户中一定存在这些项目或 PR；实际使用时必须替换为账号内存在的项目名和仓库/PR。
- `list_projects` 上游最多返回 100 个项目且没有翻页，因此按名称解析项目或搜索项目都可能看不到第 100 个之后的数据。
- `resolve_project` 只有在测试目标明确关联了该仓库时才会返回项目；它返回空并不证明项目不存在，但适配器不会在无匹配时猜测项目，也不会自动改查项目列表。
- 按仓库读取 PR 或结论时，如果 `resolve_project` 返回多个项目，适配器停止并返回歧义错误，需要调用者改用其他可唯一确定的方式，当前版本未提供额外的项目限定参数。
- `pull-request` 的 `sessions` 只包含 `repoFullName` 与仓库完全匹配（忽略大小写）的运行；没有仓库字段的运行单独列出，其他仓库的运行只计数。
- `answer` 只读取 `list_defects` 的汇总，不读取 `get_test_session` 或 `get_test_result` 的逐条证据；测试运行列表由 `pull-request` 对象单独提供。
- 搜索结果只覆盖项目名称、项目描述和可解析的 `owner/repo` 仓库匹配；不会搜索 PR、测试运行或缺陷内容。
