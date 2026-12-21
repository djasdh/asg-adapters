# Appwrite 数据库与部署适配器

- 适配器 ID：`io-github-appwrite-7244331a`
- 平台：Appwrite（`mcp-server-appwrite` 3.2.1，stdio）
- 上游入口：`uvx --from mcp-server-appwrite==3.2.1 mcp-server-appwrite`

本包只暴露可查证的业务读取能力：数据库、数据库列表、部署、部署列表。上游的 `api`、`model` 标签没有在本包中冒充业务对象；工具目录或 SDK 模型不作为数据对象提供。

## 业务输入

| 地址 | 业务含义 | 必需业务参数 |
| --- | --- | --- |
| `io-github-appwrite-7244331a@database=<databaseId>` | 读取一个数据库 | Appwrite 数据库 ID |
| `io-github-appwrite-7244331a@databases` | 读取数据库列表第一页 | 无 |
| `io-github-appwrite-7244331a@databases?offset=<offset>` | 读取数据库列表后续页 | 非负整数偏移 |
| `io-github-appwrite-7244331a@deployment=function/<functionId>/<deploymentId>` | 读取一个 Function 部署 | Function ID、部署 ID |
| `io-github-appwrite-7244331a@deployment=site/<siteId>/<deploymentId>` | 读取一个 Site 部署 | Site ID、部署 ID |
| `io-github-appwrite-7244331a@deployments=function/<functionId>` | 读取该 Function 的部署列表第一页 | Function ID |
| `io-github-appwrite-7244331a@deployments=site/<siteId>` | 读取该 Site 的部署列表第一页 | Site ID |
| 上述部署列表地址加 `?offset=<offset>` | 读取部署列表后续页 | 非负整数偏移 |

搜索业务能力只需传查询词，不接受内部工具名或内部 ID。搜索会按名称或 ID 匹配数据库，最多扫描前 25 个数据库，返回可继续 `resolve` 的数据库候选。

## 业务输出

- `database`：上游 `tablesdb_get` 返回的数据库文档，原样放在 `data`，并带 `collection` 链接回数据库列表。
- `databases`：`data.items` 是数据库引用记录数组，每项含 `ref`、`text`；`data.total` 为总数；顶层 `links.next`、`links.prev` 提供后续页。
- `deployment`：上游 `functions_get_deployment` 或 `sites_get_deployment` 返回的部署文档，原样放在 `data`，并带 `collection` 链接到同一 Function 或 Site 的部署列表。
- `deployments`：`data.items` 是部署引用记录数组，每项含 `ref`、`text`；`data.total` 为总数；顶层 `links.next`、`links.prev` 提供后续页。
- 搜索运行结果：成功返回 `{ ok: true, latencyMs, results }`，每个候选为单行 `text` 加 `ref`；失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

对象冲突或地址格式错误使用 `OBJECT_INVALID_REF`；上游 404 映射为 `OBJECT_NOT_FOUND`；上游 401/403 或未配置项目映射为 `OBJECT_AUTH_REQUIRED`；其他上游或解析错误直接抛错。

## 上游工具与中间转换

所有上游访问都经 `ctx.mcp.call('appwrite_call_tool', { tool_name, arguments })`，不调用写入工具，不建立会话，也不依赖之前的搜索或工具列表。

| 下游能力 | 上游 `tool_name` | 传给 `arguments` 的参数 | 响应解析 |
| --- | --- | --- | --- |
| 读取数据库 | `tablesdb_get` | `{ database_id }` | 取文本内容中的 JSON 对象，校验 `$id` |
| 数据库列表 | `tablesdb_list` | `{ queries: ['{"method":"limit","values":[5]}', '{"method":"offset","values":[offset]}'] }` | 读取 `databases` 数组和 `total`，转换为 `database` 引用 |
| 搜索数据库 | `tablesdb_list` | 同上，按 5 条一页最多扫描 25 条 | 按 `name`、`$id` 过滤，生成单行候选 |
| 读取 Function 部署 | `functions_get_deployment` | `{ function_id, deployment_id }` | 取 JSON 对象，校验 `$id` |
| 读取 Site 部署 | `sites_get_deployment` | `{ site_id, deployment_id }` | 取 JSON 对象，校验 `$id` |
| Function 部署列表 | `functions_list_deployments` | `{ function_id, queries }` | 读取 `deployments` 数组和 `total`，转换为 `deployment` 引用 |
| Site 部署列表 | `sites_list_deployments` | `{ site_id, queries }` | 读取 `deployments` 数组和 `total`，转换为 `deployment` 引用 |

地址中的业务 ID 会校验为 Appwrite 常用 ID 形式（字母数字开头，允许 `.`、`_`、`-`，最长 36 字符）；引用中的 ID 做百分号编码，解析地址时解码。分页固定每页 5 条，避免上游 stdio 在结果超过 4000 字符时改为资源摘要而无法读取完整 JSON。

## 部署与凭据要求

`gateway.yaml` 使用 PyPI 包 `mcp-server-appwrite==3.2.1`，运行环境需要可用的 `uv`/`uvx` 和 Python，不额外安装适配器依赖。

至少设置以下环境变量后再启动网关：

- `APPWRITE_PROJECT_ID`：Appwrite 项目 ID。
- `APPWRITE_API_KEY`：该项目 API Key，需至少能读取数据库、Functions、Sites。该值是密钥，不要写入仓库。
- `APPWRITE_ENDPOINT`：Appwrite API 端点。Appwrite Cloud 填 `https://cloud.appwrite.io/v1`；自托管填对应端点。

没有项目凭据时，上游 stdio 可能进入 Appwrite Zero 临时项目模式，但该模式需要先执行写入类工具创建临时项目，本适配器不会这样做。因此本包的实际读取以已配置项目 ID 和 API Key 为前提。远端 `https://mcp.appwrite.io/` 使用 OAuth Bearer 令牌，本片段未配置远端传输。

## 未实测情况与限制

- 未在真实 Appwrite 项目上实测。编写环境没有可用凭据和网络调用，因此数据库、部署读取、分页、搜索和错误映射均未做端到端验证。
- 上游仓库节选直接确认了 `appwrite_call_tool`、`sites_get` 等名称；本包使用的 `tablesdb_get`、`tablesdb_list`、`functions_*_deployment(s)`、`sites_*_deployment(s)` 是按上游服务与动词命名规则实现的，部署前需在目标 Appwrite MCP 版本核对实际 route 名与返回字段。
- 上游 stdio 对超过 4000 字符的结果可能返回资源摘要；本包将其识别为截断错误，不返回空壳数据。单对象过大时可能无法读取完整内容。
- 搜索只覆盖数据库名称和 ID，只扫描前 25 个数据库，不搜索部署，不做跨对象组合或分析。
