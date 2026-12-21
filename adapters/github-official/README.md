# github-official

GitHub 官方 MCP 的 ASG 单源适配器。本适配器只读，不调用创建、修改、删除或评论类写操作。

## 上游与地址

- 上游项目：`github/github-mcp-server`
- 材料给定 revision：`ec4b2f8ab0275805b39c71c85f23b0e27254ffc4`
- 部署入口：GitHub 托管的远程 MCP 服务 `https://api.githubcopilot.com/mcp/`，传输类型为 Streamable HTTP。
- 实际使用工具：`search_repositories`、`search_issues`、`issue_read`（仅 `method=get`）、`get_commit`。

## 可寻址对象

- `github-official@repository=<owner>/<repo>`：通过 `search_repositories` 使用 `repo:owner/repo` 精确定位，并校验返回的 `full_name`。示例：`github-official@repository=github/github-mcp-server`。
- `github-official@issue=<owner>/<repo>#<number>`：通过 `issue_read` 的 `get` 方法读取；响应编号必须与地址一致，Pull Request 会被拒绝。示例：`github-official@issue=github/github-mcp-server#1`。
- `github-official@commit=<owner>/<repo>@<sha>`：通过 `get_commit` 读取，支持 7 至 40 位十六进制 SHA，并校验返回提交 SHA。示例：`github-official@commit=github/github-mcp-server@ec4b2f8ab0275805b39c71c85f23b0e27254ffc4`。

Issue 与 Commit 对象会返回指向所属仓库的 `links.repository`。Issue 和 Commit 的解析要求上游返回 JSON 对象；若上游以纯文本或非对象格式返回，会报 `OBJECT_UPSTREAM_ERROR`。

## 搜索能力

搜索入口 ID 为 `gateway.search:github-official`。它同时调用 `search_repositories` 与 `search_issues`，交替合并两类结果并截断到 `recallLimit`（默认 10，最大 30）。Issue 搜索结果会过滤 Pull Request。查询直接使用 GitHub 搜索语法，例如 `github mcp server` 或 `repo:github/github-mcp-server is:issue is:open`。单类搜索失败而另一类有结果时返回部分结果；全部没有结果且存在失败时返回 `kind: api` 的错误。

## 部署

将 `gateway.yaml` 中的四个 `search.sources` 实例和 `extensions.github-official.mcp_sources` 合并到网关配置。四个实例分别绑定一个原生只读工具，均使用同一个远程地址和 `Authorization` 请求头。

## 凭据要求

托管的 GitHub MCP 服务要求授权。网关通过环境变量注入请求头值：

```sh
export GITHUB_MCP_AUTHORIZATION='Bearer <GitHub PAT>'
```

环境变量的值应包含 `Bearer ` 前缀和实际 GitHub Personal Access Token；不要将真实凭据写入配置文件或仓库。公开仓库只读通常可使用权限较少的经典 PAT；读取私有仓库需要相应的 `repo` 权限。细粒度 PAT 需按实际访问范围授予仓库内容、Issue 等只读权限。未配置 OAuth 流程，本配置使用 PAT 静态请求头。缺少凭据或凭据无效时，对象解析会以 `OBJECT_AUTH_REQUIRED` 或上游错误失败，搜索会返回 `ok:false`。

本适配器没有提供免凭据示例，因为所给官方远程接入方式要求 OAuth 或 PAT。

## 未实测情况

交付前未使用真实 GitHub 账号、PAT 或网关执行联调，也未实际调用该远程服务。因此以下内容仅依据材料中的上游说明和已知工具 Schema 编写，尚未实测：

- 当前 revision 托管服务的工具可用性、响应 JSON 包装形式和实际问题文本；
- `search_issues` 与 `search_repositories` 的默认分页数量及搜索结果字段；
- PAT 权限、速率限制、网络失败和服务端鉴权失败的具体返回形式；
- 示例地址对应的对象在当前时刻是否存在或可访问。

Issue 示例用于展示地址格式，未在真实账号下验证该编号当前是否仍为 Issue 而非 Pull Request。若实测发现上游响应结构或工具参数与上述假设不同，需要按实际返回调整解析逻辑。
