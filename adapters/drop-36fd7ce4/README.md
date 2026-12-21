# DROP 适配器（drop-36fd7ce4）

本适配器面向自托管 DROP PaaS 的远程 MCP 服务 `https://{drop_host}/api/v1/mcp`，只暴露只读业务对象：应用部署状态 `deployment` 与日志 `log`。上游 MCP 通过 OAuth 登录后使用，网关侧以 Bearer 访问令牌调用。

## 业务输入与输出

### 搜索 `drop-36fd7ce4` 应用部署

- 输入：`query`（在应用名、状态、URL、描述等候选文本中做不区分大小写的子串匹配）；可选 `recallLimit` 控制候选数，上限 50，默认 20。
- 输出：`drop-36fd7ce4@deployment=<appName>` 形式的候选引用及单行标题/摘要。
- 上游工具：`list_apps`。
- 中间转换：读取工具结果，兼容 `structuredContent`、JSON 文本及普通文本列表；提取应用名并去重，按查询过滤，生成可直接 `resolve` 的引用。此搜索只返回候选，不预取单个应用状态。

### 读取部署对象 `deployment`

- 业务输入：地址 `drop-36fd7ce4@deployment=<appName>`，`<appName>` 必须是不含路径分隔符的应用名。
- 输出：`{ type: "deployment", data, links }`。`data` 保留 `app_status` 返回的状态字段；若上游返回普通文本，则收敛为 `{ kind, app, text }`。`links.log` 指向该应用的运行日志对象。
- 上游工具：`app_status`，参数 `{ name: <appName> }`。
- 中间转换：校验引用格式；从 MCP 结果中解码对象或文本；把上游的“应用不存在”类错误映射为 `OBJECT_NOT_FOUND`，认证类错误映射为 `OBJECT_AUTH_REQUIRED`。

### 读取日志对象 `log`

- 运行时日志：地址 `drop-36fd7ce4@log=app:<appName>`，调用上游 `app_logs`，参数 `{ name: <appName> }`。输出 `{ kind: "runtime", app, ... }`，并提供 `links.deployment` 指回该应用部署对象。
- 构建日志：地址 `drop-36fd7ce4@log=deploy:<deployId>`，调用上游 `get_deploy_logs`，参数 `{ deploy_id: <deployId> }`。输出 `{ kind: "build", deploy_id, ... }`，上游文本日志保留在 `text` 字段。
- 中间转换：按 `app:` / `deploy:` 前缀区分两种日志来源；只解析本次读取的日志，不预取关联部署或其它日志。

### 未提供的对象

材料中没有可查证的只读“读取应用文件/源码文件”上游工具；`deploy_files` 属于部署写入能力，不能作为文件读取对象。因此未声明 `file` 对象，也没有用空壳冒充文件数据。

## 上游工具与调用约束

- 仅通过 `ctx.mcp.call` 只读调用 `list_apps`、`app_status`、`app_logs`、`get_deploy_logs`。
- 这些工具在 `gateway.yaml` 中分别绑定为私有 `adapter_only` 源，不把上游工具逐个暴露为独立业务能力。
- 查询时使用应用名或部署 ID；运行日志与应用状态的定位不需要先调用搜索或获取内部 ID。构建日志使用调用者已经持有的部署 ID。
- 已尝试兼容上游返回 `structuredContent` 与文本内容两种常见形态；字段以实际返回为准，不做字段伪造。

## 部署配置

1. 将 `gateway.yaml` 中四个源的 URL 主机 `drop.example.com` 替换为实际 DROP 实例的公开主机名，路径保持 `/api/v1/mcp`。
2. 按网关的 MCP 远程传输配置启用该 HTTP 源。上游声明为 Streamable HTTP，并需要 OAuth。
3. 将环境变量 `DROP_ACCESS_TOKEN` 设置为该 DROP 实例签发的有效访问令牌；网关仅保存 `env:DROP_ACCESS_TOKEN` 占位，不包含任何实际凭据。
4. 将 `gateway.yaml` 的 `search` 与 `extensions` 片段并入网关配置，扩展键保持为 `drop-36fd7ce4`，并确认 `mcp_sources` 与 `search.sources` 对应。

## 凭据要求

- 需要能访问目标 DROP 实例 MCP 接口的 OAuth 访问令牌，并具备读取应用列表、应用状态、运行日志和部署构建日志的权限。
- 不需要、也不应在适配器文件中写入实际令牌、密码或 OAuth 客户端密钥。
- 若令牌过期、未授权或实例未启用 MCP，读取会返回 `OBJECT_AUTH_REQUIRED` 或搜索错误；需重新完成 OAuth 授权或更新网关环境变量。

## 未实测情况

- 未连接真实 DROP 实例，未执行 OAuth 授权，也未对具体实例运行搜索、对象读取和日志读取。
- 上游工具的只读参数来自给定材料中的工具名称与调用痕迹；应用状态、应用列表的真实文本/JSON 输出形态未在材料中完整展示，因此代码对多种常见输出形态做了兼容，但仍需在真实实例上确认字段映射。
- `app_logs` 只传 `{ name }`，依赖上游使用其默认日志行数；若目标版本要求额外参数，需要按真实 Schema 补充并在实例上复测。
- 构建日志 ID 的合法格式与上游实际生成的 ID 规则未在材料中完整给出，代码采用宽松的安全字符校验。
