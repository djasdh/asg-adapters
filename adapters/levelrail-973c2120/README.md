# levelrail-973c2120

Levelrail 自托管控制面的只读适配器。它只提供数据库与部署两类业务对象的读取能力，不执行创建、修改、删除、部署、回滚或重启。

## 业务能力

| 能力 | 地址格式 | 返回类型 | 上游工具 | 中间转换 |
| --- | --- | --- | --- | --- |
| 读取一个数据库 | `levelrail-973c2120@database=<数据库名>` | `database` | `get_database` | 从地址解码数据库名，调用 `{name}`；从直接对象或 `database`/`item`/`data` 包装中取出记录。 |
| 列出一页数据库 | `levelrail-973c2120@databases[?cursor=<游标>]` | `databases` | `list_databases` | 首次调用 `{}`，有游标时调用 `{cursor}`；从 `databases`/`items`/`data` 取记录数组，每行转为 `levelrail-973c2120@database=<名称>` 引用。 |
| 读取一个部署 | `levelrail-973c2120@deployment=<部署ID>` | `deployment` | `get_deployment` | 从地址解码部署 ID，调用 `{id}`；从直接对象或 `deployment`/`item`/`data` 包装中取出记录。 |
| 列出一页部署 | `levelrail-973c2120@deployments[?cursor=<游标>]` | `deployments` | `list_deployments` | 首次调用 `{}`，有游标时调用 `{cursor}`；从 `deployments`/`items`/`data` 取记录数组，每行转为 `levelrail-973c2120@deployment=<ID>` 引用。 |

集合对象返回 `data.items`，每项包含 `ref` 和单行 `text`。上游返回 `next_cursor` 或 `nextCursor` 时，集合顶层提供 `links.next`，其地址可再次解析；不预取下一页，不提供伪造的上一页。单个对象返回上游记录作为 `data`，不附带未经请求的关联对象。

本适配器未声明搜索能力。材料中没有可核实的上游全文搜索工具及参数，因此没有把列表伪装成搜索，也没有声明 `provides: ["search"]`。需要筛选、排序、跨对象组合或分析时，由 Agent 先读取集合或指定对象，再在 Python 中处理。

## 上游工具与凭据

绑定的只读上游工具为 `levelrail-mcp@1.8.2` 的 `list_databases`、`get_database`、`list_deployments` 和 `get_deployment`。每个原生工具在 `gateway.yaml` 中单独绑定，全部标记为 `adapter_only`，只通过 `ctx.mcp.call` 访问。

部署前必须提供：

- `LEVELRAIL_API_URL`：Levelrail 控制面 API 基址，例如 `https://levelrail.example.com`。
- `LEVELRAIL_API_TOKEN`：在目标 Levelrail 实例创建的 API 令牌，建议使用只读令牌。这里不包含任何实际令牌。

网关会把 `APP_MCP_MODE` 固定为 `read-only`。若改用远端 Streamable HTTP 入口，还必须使用带 `Authorization: Bearer <token>` 的请求头，并在目标实例启用 `mcp-http` 功能；本包采用官方 npm 包的 stdio 方式，不依赖该远端开关。

## 部署

需要 Node.js 与 `npx`，并能从 npm 拉取 `levelrail-mcp@1.8.2`。在网关环境中设置上述两个环境变量，合并 `gateway.yaml` 的 `search.sources` 与 `extensions.levelrail-973c2120`，并加载 manifest 与 `index.mjs`。每个 MCP 源都会启动一个只读 `levelrail-mcp` 子进程，超时为 30 秒。

## 错误与未实测情况

- 地址格式或百分号编码错误时抛出 `OBJECT_INVALID_REF`。
- 上游明确报告未找到对象时抛出 `OBJECT_NOT_FOUND`。
- 上游错误文本表明认证或权限失败时抛出 `OBJECT_AUTH_REQUIRED`。
- 上游数据缺少对象记录、数组或必需标识字段时抛出 `UPSTREAM_INVALID`；其他上游或传输失败抛出 `UPSTREAM_ERROR`。

本次没有可用的 Levelrail 实例和 API 令牌，因此没有进行真实网络读取或端到端验证。工具名和 `name`、`id`、`cursor` 参数按 Levelrail MCP 1.8.2 的只读接口约定绑定，响应包装兼容直接对象、常见包装键和 JSON 文本内容；部署前应在实际实例上核对 `tools/list`、数据库标识字段、部署标识字段及分页游标。manifest 中的数据库名、部署 ID 和集合地址是地址格式示例，不代表某个真实实例中必然存在同名资源。
