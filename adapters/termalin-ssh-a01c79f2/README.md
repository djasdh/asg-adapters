# termalin-ssh-a01c79f2

这是 Termalin SSH MCP 的只读 ASG 单源适配器。上游平台身份是 `in.termal/termalin-web`（Termalin SSH MCP Server，仓库 `termalinapp/termalin-plugin`，远端 `https://termal.in/mcp`）；`termalin-ssh-a01c79f2` 是本适配器的本地身份，不是上游工具名或插件名。适配器只绑定读取所需的上游工具，不绑定 `ssh_exec`、`sftp_write`、`job_start`、备份或任何写入类工具。

## 业务输入

所有对象都可以只凭 ref 冷启动读取，不依赖先搜索；搜索只用于发现服务器。

- 搜索：`engine.search(query, options, ctx)`。`query` 是按空白拆分的服务器关键词，匹配 `hosts_list` 返回记录的单行文本；`options.recallLimit` 为候选数，范围 1–50，默认 10。搜索只读取 `hosts_list`，再在适配器内过滤，不预取监控指标。
- `termalin-ssh-a01c79f2@metric=<host>[?hours=<小时数>]`：`host` 是 `hosts_list` 中的服务器名称或 ID；`hours` 可选，默认 6，范围 1–720。例如 `termalin-ssh-a01c79f2@metric=prod?hours=24`。
- `termalin-ssh-a01c79f2@database=<host>/<engine>/<database>`：`engine` 可为 `postgres`、`mysql`（MariaDB ）`、`redis`、`mongodb`、`sqlite`。例如 `termalin-ssh-a01c79f2@database=prod/postgres/postgres`。
- `termalin-ssh-a01c79f2@table=<host>/<engine>/<database>/<table>[?limit=<1-500>&offset=<非负整数>]`：仅支持 SQL 引擎 `postgres`、`mysql`、`sqlite`。`table` 必须是简单标识符，默认 `limit=50`、`offset=0`。例如 `termalin-ssh-a01c79f2@table=prod/postgres/postgres/pg_class?limit=10&offset=0`。
- `termalin-ssh-a01c79f2@file=<host>:/<绝对路径>`：读取指定文件，路径不能是 `/`。例如 `termalin-ssh-a01c79f2@file=prod:/etc/os-release`。
- `termalin-ssh-a01c79f2@directory=<host>:/<绝对路径>`：列目录，返回集合引用记录。例如 `termalin-ssh-a01c79f2@directory=prod:/etc/`。

调用者不需要先取内部 ID，也不需要拼上游工具参数；服务器选择通过 `hosts_list` 搜索候选或直接使用已知服务器名称/ID 表达。`prod`、`postgres`、`pg_class` 等示例值是说明格式的账户内资源示例，不是伪造的上游返回值。

## 业务输出

- `metric`：`{ type: "metric", data: { host, hours, metrics } }`，`metrics` 为 `server_metrics` 返回内容原样包装。
- `database`：`{ type: "database", data: { host, engine, database, tables } }`，`tables` 从 `data_tables` 响应的数组或 `tables/items/result/results` 字段提取。
- `table`：`{ type: "table", data: { host, engine, database, table, limit, offset, rows }, links?: { next?: { ref, text } } }`。`rows` 从 `data_query` 响应的数组或 `rows/items/records/result/results` 字段提取；当本页行数等于 `limit` 时给出 `links.next`，下一页仍按同一 ref 格式解析，不预取。
- `file`：`{ type: "file", data: { host, path, content } }`，`content` 优先取 `sftp_read` 的纯文本响应，其次取结构化响应中的字符串 `content/text/data` 字段。
- `directory`：`{ type: "directory", data: { host, path, items } }`，`data.items` 是 `{ ref, text }` 引用记录数组；目录项生成 `directory` ref，文件项生成 `file` ref，不读取子项内容。
- 搜索：`{ ok, latencyMs, results: [{ ref, text }] }`，`ref` 指向 `metric` 对象；失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 错误会抛出带 `code` 的异常：非法地址为 `OBJECT_INVALID_REF`，凭据问题为 `OBJECT_AUTH_REQUIRED`，其他上游读取/解析问题为 `OBJECT_UPSTREAM_ERROR`。不把工具错误当作对象数据返回。

## 上游工具与中间转换

| 上游工具 | 用途 | 适配器内转换 |
| --- | --- | --- |
| `hosts_list` | 搜索服务器 | 读取服务器列表，按关键词在单行 JSON 文本中过滤，生成 `metric=<host>` 引用；只读取一次，不在此处调用监控。 |
| `server_metrics` | 读取指标 | 解析 `metric=<host>[?hours=N]`，把 `host`、`hours` 传给上游，返回指标对象。 |
| `data_tables` | 读取数据库表清单 | 解析 `database=<host>/<engine>/<database>`，校验引擎，传 `host`、`engine`、`database`。 |
| `data_query` | 读取表行 | 解析 `table=...`，校验 SQL 引擎和表标识符，构造只读 `SELECT * FROM <quoted table> LIMIT n OFFSET m`，固定传 `allowWrites: false`；按 `limit` 生成下一页链接。 |
| `sftp_read` | 读取文件内容 | 解析 `file=<host>:/path`，传 `host`、`path`，把文本或结构化内容归一为 `content`。 |
| `sftp_list` | 列目录 | 解析 `directory=<host>:/path`，传 `host`、`path`，把条目转换为 `file` 或 `directory` 引用记录。 |

上游响应统一从 MCP 的 `structuredContent` 或 `content[].text` 解析：优先 JSON，无法解析的纯文本仅用于文件读取。所有调用都只通过 `ctx.mcp.call` 进行，且均为读取操作；跨对象比较、过滤、分析和导出留给 Agent 在 Python 中完成。

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入网关扩展目录。
2. 在网关环境变量中设置 `TERMALIN_AUTHORIZATION`。因为 `gateway.yaml` 使用远端 HTTP 头和 `Authorization: "env:TERMALIN_AUTHORIZATION"`，该变量值应包含完整的 `Bearer ` 前缀和 Termalin 账户页 “API keys & MCP” 生成的 API key，即 `Bearer <API_KEY>`。不要把实际密钥写入仓库、README 或任何源文件。
3. 上游凭据条件：需要 Termalin 账户；账户需有 Pro 或 14 天试用；至少有一台已安装 Termalin Connector 并已登记的服务器。API key 需在账户中授权访问目标服务器，建议保持只读策略；本适配器也不会调用 SSH 写命令或数据库写入。
4. `gateway.yaml` 中每个上游工具单独绑定一个 `adapter_only` 实例，全部列入 `extensions.termalin-ssh-a01c79f2.mcp_sources`。网关不支持 OAuth 交互时使用上述 API key；若使用支持 OAuth 的客户端，则需改用客户端 OAuth，本网关片段未实现 OAuth 流程。
5. 可选替代方案：注册表提供了 stdio 桥接包 `termalin-mcp@0.1.2`，可把 transport 改为 `{type: stdio, command: npx, args: ["-y", "termalin-mcp@0.1.2"]}` 并在每个 source 的 env 中传原始 `TERMALIN_API_KEY`；本包默认采用官方远端 HTTP，未展开该替代配置。

## 未实测情况

本次没有提供任何 Termalin 凭据、已登记服务器或账户资源，因此没有对 `https://termal.in/mcp` 执行真实调用，所有示例中的服务器名 `prod`、数据库名 `postgres` 及表名 `pg_class` 只说明地址格式，不保证在某个账户中存在。上游工具名来自插件文档，但本次节选未包含完整工具 Schema：参数名 `host`、`hours`、`engine`、`database`、`query`、`allowWrites`、`path` 是依据技能文档描述的约定推断；`sftp_read`、`sftp_list` 的参数和返回结构在节选中尤其不完整，响应字段归一逻辑采用多候选键的容错解析。认证错误识别依赖消息关键词启发式判断。实际部署前应使用真实只读 API key 验证一次 `hosts_list`、`server_metrics`、`data_tables`、`data_query`、`sftp_read`、`sftp_list` 的参数名与返回结构，并按实际账户资源调整 manifest 示例。
