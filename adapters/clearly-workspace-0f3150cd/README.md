# Clearly Workspace 适配器

- 适配器 ID：`clearly-workspace-0f3150cd`
- 上游服务：Clearly Workspace（MCP Registry 名称 `sh.clearly/clearly`）
- 上游仓库：<https://github.com/clearly-sh/clearly>
- 上游地址：`https://relay.clearly.sh/mcp`
- 证据版本：MCP Registry revision `4531b3668910be46b29ac63766dc076fc22505b3`，服务版本 `5.28.0`

## 部署方式

Clearly 是托管式远端 MCP 服务，不是本地 npm 包，也没有可部署的本地服务端。`gateway.yaml` 使用 streamable HTTP 传输连接原地址，并为只读功能分别绑定三个原生工具：

- `clearly_catalog`：读取工作区根目录清单，供 `workspace` 对象使用。
- `clearly_read`：按工作区虚拟路径读取条目，供 `task` 与 `music-track` 对象使用。
- `clearly_grep`：按文本模式搜索工作区内容，供搜索入口使用。

`clearly_write`、`clearly_edit`、`clearly_delete` 未绑定，适配器保持只读。

## 凭据要求

上游文档说明认证方式为 OAuth 2.1，并支持动态客户端注册；普通 MCP 客户端通常只需填写 URL 后完成登录。适配器本身不实现 OAuth 登录流程，也不保存浏览器会话。请先在支持 OAuth 的 MCP 客户端或 Clearly 工具中完成授权，再把得到的 Bearer 访问令牌放入环境变量 `CLEARLY_ACCESS_TOKEN`。`gateway.yaml` 只保存 `env:CLEARLY_ACCESS_TOKEN` 占位，不包含任何实际令牌。

工作区由凭据在登录或授权时选择。一个网关条目只保存一份凭据；需要同时连接多个工作区或代理时，可把上游 URL 改为文档列出的 `/mcp/w/<workspaceId>` 或 `/mcp/w/<workspaceId>/a/<agentId>` 形式，并分别配置凭据。其中代理路径段只用于寻址，权限仍取决于令牌本身。

没有公开匿名数据；未授权时读取和搜索都会失败，适配器会把 401、403 或认证错误映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

| 对象 | 地址格式 | 读取方式 |
|---|---|---|
| `workspace` | `clearly-workspace-0f3150cd@workspace=~` | 调用 `clearly_catalog` 获取当前凭据绑定工作区的根清单 |
| `task` | `clearly-workspace-0f3150cd@task=<工作区路径>` | 调用 `clearly_read` 读取该虚拟路径 |
| `music-track` | `clearly-workspace-0f3150cd@music-track=<工作区路径>` | 调用 `clearly_read` 读取该虚拟路径 |

`task` 与 `music-track` 的地址值是 Clearly 工作区中的虚拟路径，例如 README 中的 CLI 使用 `~`、`ls ~`、`grep ... ~` 这类路径形式。清单中的 `~/tasks/example.md`、`~/music/example.mp3` 仅示范地址格式，不表示这两个示例文件必然存在；实际路径应从 `workspace` 清单或搜索结果获得。

搜索入口 `gateway.search:clearly-workspace-0f3150cd` 调用 `clearly_grep`，把搜索命中的路径转换为 `task` 引用。搜索只覆盖能由上游文本检索命中的条目，不保证能搜到二进制音乐文件或所有对象类型。结果会去重并截断到 `options.recallLimit`，默认 10 条、最多 50 条；每条 `text` 保持单行。

## 响应与错误

`resolve` 直接返回上游工具的结果载荷：

- `workspace` 返回 `{ path: "~", catalog }`。
- `task` 和 `music-track` 返回 `{ path, document }`。

结构化响应优先使用 `structuredContent`；否则尝试解析文本内容中的 JSON，再回退为文本或其他内容块。工具返回 `isError` 或调用失败时不会生成对象，而是抛出错误。错误码包括 `OBJECT_INVALID_REF`、`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 和 `OBJECT_UPSTREAM_ERROR`。

## 未实测情况

本适配器未连接真实 Clearly 服务实测，因为当前环境没有可用凭据。以下内容依据公开 README、MCP Registry 信息和工具名称编写，尚未由真实响应验证：

1. OAuth 授权后的 Bearer 令牌可通过 `Authorization: Bearer` 直接用于该远端地址。
2. `clearly_catalog` 可在无参数调用时返回当前工作区根清单，`clearly_read` 接受 `{ path }`，`clearly_grep` 接受 `{ pattern }`；上游工具参数 Schema 未随材料提供，若实际字段名不同需要调整。
3. 上游响应的 `structuredContent` 或文本格式，以及 `clearly_read` 对音乐文件等非文本内容的返回形式。
4. `clearly_grep` 的实际输出版式、路径样式和默认检索范围。适配器已兼容若干常见结构化字段和 `路径:行号:内容` 文本格式，但未用真实输出核对。
5. 工作区中任务和曲目的实际路径约定。对象是否属于 `task` 或 `music-track` 由调用者选择的地址类型决定，适配器无法从上游元数据独立校验类型。

若真实环境中的工具参数或响应格式与上述假设不同，应以 Clearly 的实际 MCP Schema 为准修改 `index.mjs`。
