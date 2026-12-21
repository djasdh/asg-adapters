# qpm-796b3fca

QPM 公司管理 MCP 的只读单源适配器。上游是托管服务 `https://qpm.solutions/api/mcp`（Streamable HTTP，OAuth 2.1 动态客户端注册 + PKCE）。适配器本身不执行登录，也不保存凭据；实际访问权限完全取决于网关连接 QPM 后所获得的授权。

## 对外业务能力

只对外提供对象读取解析：`resolve(address, options, ctx)`。地址格式由适配器定义，第一个 `@` 之前由网关分发并补齐适配器 ID。

| 对象类型 | 地址格式 | 业务输入 | 业务输出 |
| --- | --- | --- | --- |
| company | `qpm-796b3fca@company=<组织名称或标识>` | 组织名称、key、slug 或 id | `{ type: "company", data: <上游组织对象>, links: {}, ref: "..." }` |
| workspace | `qpm-796b3fca@workspace=<工作区名称或标识>` | 工作区名称、key、slug 或 id | `{ type: "workspace", data: <上游组织/工作区对象>, links: {}, ref: "..." }` |
| project | `qpm-796b3fca@project=<项目 key 或标识>` | 项目 key、名称或标识 | `{ type: "project", data: <上游项目对象>, links: {}, ref: "..." }` |
| task | `qpm-796b3fca@task=<任务 key 或标识>` | 任务 key（例如 `DEMO-1`）或标识 | `{ type: "task", data: <上游任务对象>, links: {}, ref: "..." }` |

`data` 保留上游响应中的对象内容，不做字段裁剪或二次加工；`ref` 是依据上游对象返回的 `id`、`key`、`identifier`、`slug` 或 `name` 重新编码出的可寻址引用；没有可靠字段时不会伪造。当前没有已验证的关联关系，因此 `links` 为空对象，不预取评论、目标或其他对象。

对象读取支持冷启动：只要地址中的标识存在且账号有权限，直接调用上游即可，不依赖先搜索、会话历史或工具列表。

## 上游工具与中间转换

| 适配器对象 | 上游只读工具 | 中间转换 |
| --- | --- | --- |
| company、workspace | `organizations_list` | 无参数读取组织列表；从 `organizations`、`items`、`data`、`results` 或顶层数组中取出候选；按 `id`、`key`、`identifier`、`slug`、`name`、`title` 与输入做大小写不敏感的**精确匹配**。零个匹配抛 `OBJECT_NOT_FOUND`；多个匹配抛歧义错误，不取首项。 |
| project、task | `resolve_entity` | 由于缺少上游输入 Schema，依次尝试 `{key}`、`{query}`、`{ref}`、`{identifier}` 四种参数名；遇到非参数类错误（含鉴权错误）立即停止。响应优先读取 `structuredContent`，否则拼接 `content[].text` 并解析 JSON。若响应是数组或位于 `data`/`entity`/`result`/`item` 字段，按输入标识精确匹配，不擅取首项。 |

地址中的标识使用 `decodeURIComponent` 解码；非法地址抛 `OBJECT_INVALID_REF`。上游鉴权或权限错误映射为 `OBJECT_AUTH_REQUIRED`；其他工具错误抛出包含工具名和上游原因的错误。

## 未实现的能力及原因

- **未提供搜索运行时**：`provides` 为空数组，未导出 `engine`。任务材料中只出现了 `workitems_list` 等工具名称，没有可核验的输入 Schema、分页字段或返回结构，无法确认查询参数、组织范围和分页方式，因此不猜测搜索接口，也不把未经验证的列表能力包装成搜索。
- **未实现评论、目标、KPI、决策等对象**：材料仅出现 `context_get`、`goals_list` 等名称，但没有参数与返回 Schema，也没有可对应的地址格式和关系证据；不预取、不臆造引用。
- 未实现任何写入能力：`workitems_create_smart`、`workitems_update_smart` 等写工具不绑定，因为本适配器只提供只读业务原子能力。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录，入口文件为 `index.mjs`。
2. 将 `gateway.yaml` 合并到网关配置。它注册了两个 `adapter_only` 私有 MCP 源，分别绑定 `organizations_list` 和 `resolve_entity`，传输为指向 `https://qpm.solutions/api/mcp` 的 HTTP；扩展键严格为 `qpm-796b3fca`，`mcp_sources` 非空且无重复。
3. 网关必须支持远端 Streamable HTTP MCP，并按 QPM 要求完成 OAuth 2.1（动态客户端注册、PKCE、用户登录授权）。OAuth 的授权端点、令牌端点和回调处理由网关或平台负责，`gateway.yaml` 中未写入任何凭据或 OAuth 客户端密钥。

## 凭据要求

- QPM 账号及可访问目标对象的工作区权限是必要条件。
- 网关需保留并刷新 QPM 的 OAuth 访问令牌；若部署平台支持静态请求头注入，可另行通过环境变量占位配置，但不得在配置文件、代码或本文档中写入真实令牌。
- 无凭据时对象读取预计失败并显示鉴权错误；适配器没有匿名可读的公开数据示例。

## 未实测情况与风险说明

- 当前环境没有 QPM 账号、OAuth 完成后的访问令牌，也没有联网实测，因此所有工具调用、响应结构和示例地址均**未实测**。
- 上游仓库只提供注册表和插件清单，**没有提供 MCP 工具输入/输出 Schema**。`resolve_entity` 的实际参数名和返回包装字段未获证实；代码尝试了若干常见参数名并做严格解析，但这属于对缺失 Schema 的防御性兼容，不能保证与真实服务一致。`organizations_list` 假定可无参数调用，同样未实测。
- 示例地址 `qpm-796b3fca@task=DEMO-1`、`qpm-796b3fca@project=Website`、`qpm-796b3fca@company=DEMO`、`qpm-796b3fca@workspace=DEMO` 仅表示可解析的地址格式；后三个标识取自材料中的示例名称或任务前缀，不保证在任意账号下实际存在。若上游返回结果不含可用于引用的标识字段，适配器会报错而不是伪造 ID。
- 网关对远端 OAuth MCP 的令牌托管方式未在本包内验证；若网关要求在 `gateway.yaml` 中通过请求头传递令牌，需要按平台文档补充 `env:NAME` 占位配置并验证，不在本包中猜测。
