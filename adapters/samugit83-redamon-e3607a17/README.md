# samugit83-redamon-e3607a17

本扩展把 `samugit83/redamon` 仓库的 GitHub 动态数据封装为两个业务对象与一个搜索入口：`issue`、`pull-request`。对象地址按仓库内编号定位，不依赖先前的搜索、会话或工具列表。

## 范围说明

- 已实现并声明：`issue`、`pull-request`、仓库范围内的关键词搜索。
- 未实现 `model` 与 `map`：任务节选中只出现了 RedAmon 内部 CodeFix 进程内工具 `github_repo_map` 等 Python 函数与 `GitHubRepoManager.create_pr`，没有可验证的 MCP 工具 Schema、服务地址或可用启动方式。按要求不猜测上游接口，也不声明空壳对象。因此清单中不包含这两个类型。

## 业务输入

### issue
- 输入：`samugit83-redamon-e3607a17@issue=<number>`，例如 `samugit83-redamon-e3607a17@issue=1`。
- 上游调用：`redamon_get_issue`，绑定原生工具 `get_issue`。
- 参数转换：`issue=<number>` 解析为 `number`，传入 `{ owner: "samugit83", repo: "redamon", issue_number: number }`。
- 输出：`{ type: "issue", data }`；若上游返回的 issue 带有 `pull_request` 字段，则额外给出 `links.pull_request`，指向同编号的 `pull-request` 对象，不预取该 PR。

### pull-request
- 输入：`samugit83-redamon-e3607a17@pull-request=<number>`，例如 `samugit83-redamon-e3607a17@pull-request=1`。
- 上游调用：`redamon_get_pull_request`，绑定原生工具 `get_pull_request`。
- 参数转换：`pull-request=<number>` 解析为 `number`，传入 `{ owner: "samugit83", repo: "redamon", pull_number: number }`。
- 输出：`{ type: "pull-request", data }`。

### 搜索
- 入口：`engine.id = "gateway.search:samugit83-redamon-e3607a17"`，`engine.name = "samugit83-redamon-e3607a17"`，二者严格一致。
- 输入：`query` 与 `options.recallLimit`。查询若未包含 `repo:samugit83/redamon`，会自动补上该仓库限定。
- 上游调用：`redamon_search_issues`，绑定原生工具 `search_issues`，传入 `{ query, sort: "updated", order: "desc", page: 1, perPage }`；`perPage` 取 `recallLimit` 并限制在 1 到 30。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。结果按上游返回项是否含 `pull_request` 字段生成 `issue` 或 `pull-request` 的 ref；`text` 为单行摘要，避免换行拆成多个候选。失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与响应处理

上游使用 npm 包 `@modelcontextprotocol/server-github@0.6.2`，通过 stdio 启动，原生工具为：

- `get_issue`：读取单个 issue。
- `get_pull_request`：读取单个 pull request。
- `search_issues`：按 GitHub 搜索语法检索 issue 与 pull request。

`index.mjs` 同时兼容 `structuredContent` 与 `content[].text` 中的 JSON 文本；对工具错误文本按 `401/403/unauthorized` 等归类为 `OBJECT_AUTH_REQUIRED`，按 `404/not found` 等归类为 `OBJECT_NOT_FOUND`。未使用 `list_issues`、`list_pull_requests` 等工具，因此未在网关中绑定它们。

## 部署与凭据要求

- 运行网关前需要设置环境变量 `GITHUB_TOKEN`，`gateway.yaml` 通过 `env:GITHUB_TOKEN` 将它注入为 `GITHUB_PERSONAL_ACCESS_TOKEN`。
- 该 npm GitHub MCP 服务需要 GitHub 令牌才能读取，即使是公开仓库也没有无凭据示例路径。建议使用仅授予 `samugit83/redamon` 仓库 Issues 与 Pull requests 只读权限的 fine-grained PAT，或具备公开仓库只读能力的 classic PAT。
- 不需要数据库、浏览器或额外 Python 依赖；唯一的运行时依赖是 Node.js ESM 环境与 Gateway 提供的 `ctx.mcp.call`。

## 未实测情况

- 生成时环境中没有可用的 GitHub 凭据，因此没有实际启动 npm 上游、没有进行联网读取与搜索测试。
- 示例编号 `1` 仅表示可解析地址格式，未确认该仓库存在编号 1 的 issue 或 pull request；若编号不存在，上游会返回 not found，适配器会以 `OBJECT_NOT_FOUND` 失败，不会用近似结果代替。
- `@modelcontextprotocol/server-github` 是较旧的 npm GitHub MCP 实现；若部署环境改用新版 GitHub MCP 远程服务，需要按新版工具名与鉴权头调整 `gateway.yaml` 中的绑定和传输配置，适配器代码中的业务地址与参数转换不需要改变。
