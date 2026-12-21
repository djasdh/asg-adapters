# Ekwo OS 账簿与当前用户适配器

- 适配器 ID：`ekwo-os-open-source-accounting-ledge-40178b97`
- 平台：Ekwo OS MCP（npm 包 `@ekwo-ai/mcp@0.29.0`，stdio；远端地址为 `https://mcp.ekwo.ai/mcp`）
- 身份说明：`ekwo-os-open-source-accounting-ledge-40178b97` 是扩展包 ID；`@ekwo-ai/mcp` 与 Ekwo OS 是上游平台，不是本适配器身份。

## 业务对象与能力

本扩展只暴露两类业务对象，不照搬上游全部工具。

### `book`：公司账簿

- 引用格式：`ekwo-os-open-source-accounting-ledge-40178b97@book=<company_uuid>`
- 含义：当前用户可见的一家公司及其账簿设置。一个公司对应一套账簿。
- 读取：`resolve` 校验 UUID 后调用上游 `get_company`，参数为 `{ "company_id": "<company_uuid>" }`，原样返回上游公司账簿设置对象。
- 输入：地址中的公司 UUID。调用者不需要先获取其他内部 ID。
- 输出：`{ "type": "book", "data": <get_company 原始响应对象> }`。
- 失败：地址或 UUID 非法时抛出 `OBJECT_INVALID_REF`；上游报认证、权限或凭据问题时抛出 `OBJECT_AUTH_REQUIRED`；上游明确表示公司不存在时抛出 `OBJECT_NOT_FOUND`；其他上游或网络错误按原错误抛出。
- 示例：`ekwo-os-open-source-accounting-ledge-40178b97@book=00000000-0000-0000-0000-000000000000`。这是 UUID 格式示例；实际可读的账簿地址应使用搜索返回的真实公司 UUID。

### `user`：当前用户或执行身份

- 引用格式：`ekwo-os-open-source-accounting-ledge-40178b97@user=self`，兼容 `user=me`、`user=current`。
- 含义：当前 Ekwo OS 连接所代表的用户或执行身份。
- 读取：调用上游 `status`，不传业务参数，原样返回 `status` 的结果。
- 输出：`{ "type": "user", "data": <status 原始响应对象> }`。
- 能读取到什么字段由上游 `status` 的实际返回决定，本适配器不猜测或截断字段。
- 失败：地址不支持时抛出 `OBJECT_INVALID_REF`；上游认证或配置问题映射为 `OBJECT_AUTH_REQUIRED`。

## 搜索能力

- 搜索运行时：`engine.name = "ekwo-books"`，`engine.id = "gateway.search:ekwo-books"`，与 manifest 的 `search_engines` 一致。
- 业务输入：一个查询字符串 `query`，以及可选的 `options.recallLimit`（默认 20，范围 1 到 200）。
- 上游调用：`list_companies`，不调用任何写工具。
- 中间转换：从 `list_companies` 返回的 `companies` 数组中取公司记录，用查询词对名称、公司 ID、国家、税务国家、税号、币种和当前用户角色做不区分大小写的全部词匹配，再按 `recallLimit` 截断。
- 输出：每个候选为 `{ "ref": "<适配器>@book=<公司 UUID>", "text": "名称 | 国家 | 币种 | 角色 | 公司 UUID" }`，单行文本便于网关保持一个候选一行。
- 没有匹配时返回空的 `results`。出错时返回 `{ "ok": false, "latencyMs": ..., "error": { "kind": "api", "message": "失败原因" } }`。
- 该搜索是对当前凭据可见公司列表的本地筛选，不宣称存在上游专用搜索工具。

## 上游工具与参数对应

| 业务能力 | 上游工具 | 参数 | 返回处理 |
| --- | --- | --- | --- |
| 搜索账簿候选 | `list_companies` | `{}` | 读取 `companies` 数组并本地筛选 |
| 读取指定账簿 | `get_company` | `{ company_id }` | 原样作为 `book.data` |
| 读取当前用户 | `status` | `{}` | 原样作为 `user.data` |

所有工具都只读。适配器不调用创建、修改、过账、付款或删除类工具，也不生成写操作。上游关联对象和后续数据不在本适配器的读取范围内，也不预取。

## 部署与网关片段

`gateway.yaml` 为每个原生上游工具各声明一个 `adapter_only` 的 MCP 实例，并全部列入对应扩展的 `mcp_sources`：

- `list_companies` → `ekwo_os_list_companies`
- `get_company` → `ekwo_os_get_company`
- `status` → `ekwo_os_status`

每个实例通过以下命令启动上游：

```text
npx -y @ekwo-ai/mcp@0.29.0
```

网关会把 `env:NAME` 占位解析为部署环境中的同名环境变量。不要把真实密钥写入 `gateway.yaml`、manifest 或本 README。

## 凭据与环境要求

采用 stdio 启动时，至少需要部署环境提供：

- `EKWO_SUPABASE_URL`：用户自己的 Supabase 项目地址，映射给上游 `SUPABASE_URL`。
- `EKWO_SUPABASE_ANON_KEY`：项目的 anon/publishable key，映射给上游 `SUPABASE_ANON_KEY`。上游明确拒绝 `service_role` key。
- `EKWO_EMAIL`：被代理的 Ekwo OS 用户邮箱，映射给上游 `EKWO_EMAIL`。
- `EKWO_PASSWORD`：该用户密码，映射给上游 `EKWO_PASSWORD`。

这是需要登录凭据的适配器，不存在无凭据即可读取的公开会计数据。该用户还必须已被邀请加入相应公司；`list_companies` 只返回其可见公司，`get_company` 也受同一行级权限约束。

上游也支持 `EKWO_ACCESS_TOKEN` 或 `EKWO_DB_URL` 加 `EKWO_ACT_AS_USER_ID` 的认证方式，但当前 `gateway.yaml` 固定采用邮箱密码模式；若部署改用这些方式，需要同步调整各 MCP 实例的 `env`，并保持只使用用户级凭据，不要绕过行级安全。

远端 Streamable HTTP 地址 `https://mcp.ekwo.ai/mcp` 已在注册信息中给出，但其网关鉴权头格式未在证据中明确，因此本扩展未采用远端绑定。

## 未实现与未实测事项

- 未实现发票、凭证、科目、税务、报表或其他上游对象的适配与搜索；它们不属于本任务要求的 `book`、`user` 两类对象。
- 未实现写入、过账、审批、付款等能力。
- 未提供除当前用户外的用户查询或用户列表；上游证据中没有相应的只读用户搜索工具。
- 未在真实 Ekwo OS 项目和真实用户凭据下联调；模块按已给出的 MCP 工具名称、参数和响应解析约定实现。上线前应以实际部署验证 `status`、`list_companies`、`get_company` 的响应字段、认证错误文本以及 `@ekwo-ai/mcp@0.29.0` 的工具清单。
