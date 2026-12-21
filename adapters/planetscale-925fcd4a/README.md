# planetscale-925fcd4a

PlanetScale 上游 MCP 的只读 ASG 适配器。对外提供 `branch`、`database`、`schema` 三种可按地址冷启动读取的对象；不把上游工具逐个暴露为业务能力。

## 业务输入

对象地址统一包含组织、数据库和分支三段路径，段内特殊字符使用百分号编码：

- `planetscale-925fcd4a@branch=<organization>/<database>/<branch>`
- `planetscale-925fcd4a@database=<organization>/<database>/<branch>`
- `planetscale-925fcd4a@schema=<organization>/<database>/<branch>`

示例中的 `acme/shop/main` 只用于展示格式，不代表任何实际存在的组织、数据库或分支。调用者必须提供真实可读的三段名称；适配器不会猜测默认分支，也不会用近似匹配替代指定目标。

`database` 与 `schema` 地址同样需要分支名称，因为上游对应读取工具要求分支作为执行上下文。这里的 `database` 对象表示“该数据库在指定分支上的查询性能洞察”，不是组织计费、数据库创建参数或集群配置对象。`schema` 对象表示该分支当前可见的表和视图目录，不是完整 DDL 或索引定义对象。

## 业务输出

- `branch`：返回 `{ type: "branch", data, links }`。`data` 是上游 `get_branch_metrics` 的 `view=summary` 结果，包含该分支的 CPU、内存、存储、复制延迟、连接等健康摘要（具体字段以上游实际返回为准）。`links.database` 指向同组织、同数据库、同分支的查询洞察对象，不预取。
- `database`：返回 `{ type: "database", data, links }`。`data` 是上游 `get_insights` 在 `sort_by=all` 时返回的聚合结果，通常包含 `mode`、`metrics_queried`、`limit_per_metric`、`total_unique_queries`、`queries` 等字段。`links.branch` 与 `links.schema` 分别指向分支指标和表结构目录，不预取。
- `schema`：返回 `{ type: "schema", data, links }`。`data` 保留上游 `execute_read_query` 的原始查询结果，并补充 `organization`、`database`、`branch` 标识；表清单由固定的 `information_schema.tables` 查询产生。`links.branch` 与 `links.database` 指向同一分支的指标和查询洞察，不预取。

## 上游工具与中间转换

- `branch` 使用上游 `get_branch_metrics`，参数为 `organization`、`database`、`branch`、`view: "summary"`。适配器只做地址解析和百分号解码，然后把上游结果作为对象数据返回。
- `database` 使用上游 `get_insights`，参数为 `organization`、`database`、`branch`、`sort_by: "all"`。适配器不拼接内部 ID、不预取单个查询的 fingerprint、不把洞察结果改写成数据库配置。
- `schema` 使用上游 `execute_read_query`，先由适配器把地址转换为 `organization`、`database`、`branch` 参数，再提交固定只读 SQL：

  `SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('information_schema', 'pg_catalog', 'performance_schema', 'mysql', 'sys') ORDER BY table_schema, table_name`

  同时传递 `use_replica: true`，让上游在存在副本时优先走副本。该工具在上游会创建短期只读凭据并执行查询，因此只用于只读目录读取。适配器不解析具体行形态，不猜测上游返回的列结构，完整查询结果直接放在 `data` 中。

上游工具的错误可能以普通文本前缀 `Error:` 返回，而不一定设置 `isError`。适配器会识别 `isError`、文本中的 `Error:`、认证或权限类错误以及未找到类错误；认证或权限问题映射为 `OBJECT_AUTH_REQUIRED`，未找到映射为 `OBJECT_NOT_FOUND`，地址格式问题映射为 `OBJECT_INVALID_REF`。其他上游错误直接抛出，不把错误文本当作对象数据。

未提供搜索能力。上游材料中能查到的 `search_documentation` 只用于文档检索，没有可验证的按结果地址继续读取文档对象的接口，也不能用搜索结果稳定定位分支、数据库或表结构对象。因此没有声明 `provides: ["search"]`，也没有导出 `engine`，避免把文档搜索伪装成业务对象搜索或伪造无法解析的引用。

## 部署

网关片段将三个原生上游工具分别绑定为私有 `adapter_only` 实例，全部放在 `search.sources` 下，并在 `extensions.planetscale-925fcd4a.mcp_sources` 中全部登记。启动方式是直连上游远程 MCP：

- URL：`https://mcp.pscale.dev/mcp/planetscale`
- 传输类型：`http`
- 鉴权头：`Authorization`，值通过环境变量 `PLANETSCALE_MCP_AUTHORIZATION` 注入

## 凭据要求

该远程 MCP 需要 PlanetScale 授权。部署时必须设置 `PLANETSCALE_MCP_AUTHORIZATION`，其内容应为可直接放入 `Authorization` 请求头的完整值，例如 OAuth 访问令牌对应的 `Bearer <token>`。适配器不接收调用者传入的令牌，不在地址中保存凭据，也不包含任何实际令牌或密钥。没有配置有效凭据时，读取会失败并映射为 `OBJECT_AUTH_REQUIRED`。

上游工具还需要调用者拥有对应组织、数据库、分支的读取权限；`schema` 通过 `execute_read_query` 读取，也需要该工具所需的分支读取和临时只读凭据能力。不同数据库引擎（Vitess/MySQL、Postgres、Neki）上 `information_schema.tables` 的可用性和权限由上游环境决定，失败时会按工具错误返回，不会被伪装成空表清单。

## 未实测情况

本包未使用任何真实 PlanetScale 凭据进行在线联调。以下内容只依据提供的上游工具源码节选和远程 MCP 注册信息实现，需在真实环境验证：

- 示例地址中的组织、数据库、分支均为占位符，不能假定可直接读取。
- `get_branch_metrics` 的完整响应字段由上游摘要逻辑决定，本适配器原样返回，不依赖其中未在材料中出现的字段。
- `get_insights` 在未提供时间窗口时的默认窗口由上游决定；大规模 Insights 查询也可能受上游超时或权限限制。
- `execute_read_query` 的返回体列结构与行封装方式未在材料中完整展示；适配器因此不做行级重排，直接保留原始结果。固定 SQL 已按 MySQL 与 Postgres 的 `information_schema.tables` 公共列编写，但尚未在各引擎和权限组合上实测。
- 远程 MCP 的 OAuth 令牌刷新与具体权限范围由部署方管理，未在本包中实现或测试。
