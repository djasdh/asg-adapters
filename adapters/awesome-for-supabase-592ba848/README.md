# awesome-for-supabase-592ba848

## 适配目标

本扩展把 Awesome MCP 上游中可核实的 GitHub 只读工具封装为 ASG 业务对象与搜索能力。标识保持为 `awesome-for-supabase-592ba848`，业务地址统一使用该适配器前缀，与上游平台身份分开。

本次实现仅覆盖节选材料中可直接核实的 GitHub 读取接口：问题、拉取请求、文件。材料中只出现了 Supabase 等服务的文件名，未提供其工具命名、参数与返回结构，因此没有推测或伪造 Supabase 项目、SQL、分支、日志等能力。

## 业务输入

### 对象地址

- `awesome-for-supabase-592ba848@issue=<owner>/<repo>#<number>`
  - 直接读取指定 GitHub issue。
  - 示例：`awesome-for-supabase-592ba848@issue=microsoft/vscode#1`
- `awesome-for-supabase-592ba848@pull-request=<owner>/<repo>#<number>`
  - 直接读取指定 GitHub 拉取请求。
  - 示例：`awesome-for-supabase-592ba848@pull-request=microsoft/vscode#1`
- `awesome-for-supabase-592ba848@file=<owner>/<repo>/<path>?ref=<ref>`
  - 直接读取指定仓库路径；`?ref=` 可省略，省略时由上游按默认分支行为处理。
  - 示例：`awesome-for-supabase-592ba848@file=microsoft/vscode/README.md?ref=main`

对象读取不依赖先搜索，也不依赖会话、工具列表或之前调用。

### 搜索输入

搜索能力接收 GitHub 搜索语法查询，例如：

- `repo:microsoft/vscode is:issue is:open`
- `repo:microsoft/vscode is:pr is:open`

查询原样作为 `query` 传给上游 `searchIssues`。

## 输出

### 对象读取

- `issue`：返回 `{ repository, number, text }`
- `pull-request`：返回 `{ repository, number, text }`
- `file`：返回 `{ repository, path, ref, text }`，`ref` 未指定时为 `null`
- 其中 `text` 是上游工具返回的文本内容，可能包含Markdown或普通文本格式的字段。
- 失败时抛出带 `code` 的错误：`OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_INVALID_RESPONSE`、`OBJECT_UPSTREAM_ERROR`。

### 搜索

- 成功返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`。
- `ref` 可直接交给 `resolve` 读取；`text` 是搜索结果中包含该 GitHub 链接的文本行。
- 失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 按 `options.recallLimit` 限制候选数量；未提供时最多返回 20 条。

## 上游工具与映射

`gateway.yaml` 中每个原生工具单独绑定，`index.mjs` 通过来源键调用：

| 业务用途 | 上游原生工具 | gateway 来源键 | 主要参数 |
| --- | --- | --- | --- |
| 搜索问题与拉取请求 | `searchIssues` | `awesome_supabase_search_issues` | `query` |
| 读取 issue | `getIssue` | `awesome_supabase_get_issue` | `owner`、`repo`、`issueNumber` |
| 读取拉取请求 | `getPullRequest` | `awesome_supabase_get_pull_request` | `owner`、`repo`、`pullNumber` |
| 读取文件或目录 | `getFileContents` | `awesome_supabase_get_file_contents` | `owner`、`repo`、`path`、可选 `ref` |

## 必要的中间转换

- 地址解析：把 `owner/repo#number` 拆为 `owner`、`repo`、数字编号，分别填入上游要求的 `issueNumber` 或 `pullNumber`。
- 文件地址解析：前两段作为 `owner`、`repo`，其余作为 `path`；查询串 `ref` 存在时才传给上游 `getFileContents`。
- 响应读取：只使用 `ctx.mcp.call` 的只读文本结果，不把工具错误当作对象。
- 错误归类：根据上游错误文本中的认证、权限、404 关键词映射为对应对象错误码。
- 搜索结果转换：从上游返回文本中的 GitHub 问题、拉取请求 URL 提取仓库与编号，生成可解析引用；不预取每个候选的详情。

## 部署与凭据要求

- 上游地址为 `https://supabase.awesome-mcp.xyz/mcp/{connection_id}`。
- `gateway.yaml` 中使用 `env:AWESOME_MCP_CONNECTION_ID` 作为连接 ID 占位符。需要在部署环境中提供 `AWESOME_MCP_CONNECTION_ID`，并确认网关会在 URL 中展开该 `env:` 占位符；如果当前网关只展开请求头中的 `env:`，则应在部署配置中把 URL 里的连接 ID 片段替换为该环境变量的实际值，不要把真实连接 ID 写入代码仓库。
- 连接 ID 来自 Awesome MCP 控制台：先在控制台连接对应平台，再复制连接器 URL 最后一段。
- 上游还需要已连接且具有 GitHub 读取权限的账号；本适配器只绑定只读工具，但底层连接本身可能在 Awesome MCP 控制台配置了其他权限。
- 无凭据时上游会失败并返回授权错误，适配器会报告 `OBJECT_AUTH_REQUIRED`。

## 未实测与限制

- 未在当前环境对线上 `https://supabase.awesome-mcp.xyz/mcp/{connection_id}` 执行真实调用，也未验证实际连接 ID。
- 材料节选只包含 GitHub 服务端的工具定义，未包含 `src/supabase/server.ts` 内容；因此本适配器未实现 Supabase 项目、SQL、迁移、日志、顾问、边缘函数或分支对象。
- 上游 `searchIssues`、`getIssue`、`getPullRequest`、`getFileContents` 在材料中体现为返回文本的工具，因此对象 `data.text` 保留原始文本，不强行拆分成未证实的结构化字段。
- 搜索候选依赖上游文本中出现标准 GitHub issue 或 pull 请求 URL；如果上游输出格式变化或没有包含 URL，搜索可能返回空结果或漏掉部分候选。
- 分页、结果上限和完整字段格式以真实上游返回为准，当前实现只解析单次上游调用返回的文本。
