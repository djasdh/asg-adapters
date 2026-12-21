# Heartbeat by Cotlet（heartbeat-by-cotlet-ab6468be）

## 上游与地址

- 上游：Heartbeat by Cotlet（仓库 `cotlet-connect/heartbeat-mcp`，版本 1.0.0），由 Cotlet.dev 托管的 Heartbeat 集成 MCP 服务。
- 远端地址：`https://cotlet.dev/mcp/v1`（使用 `Authorization: Bearer <COTLET_API_KEY>`）；注册信息中另有 `https://cotlet.dev/mcp/v1/heartbeat/connect`，适用于交互式登录场景，本适配器未使用。
- 对象地址：`heartbeat-by-cotlet-ab6468be@user=me`，表示当前 Cotlet 账号下 Heartbeat 的只读连接状态。该地址可冷启动解析，不依赖之前的搜索或会话。

## 能力范围

- 仅实现 `user` 对象，通过只读工具 `heartbeat_status` 获取当前账号的 Heartbeat 就绪状态，不调用任何写入或交互工具。
- 上游工具名 `heartbeat_open`、`heartbeat_read` 等虽出现在文档中，但公开材料未提供它们的输入/输出 Schema，无法在不猜测参数的情况下可靠读取成员、事件 RSVP、课程进度或失败付款数据，因此未声明 `event`、`api` 等对象。心跳集成所需的自定义端点（如 `heartbeat-event-rsvps`）需用户自行创建，地址不固定，同样不在此适配。
- 未提供搜索能力：上游未暴露可验证的搜索工具，状态对象只是单例读取。

## 凭据与部署

- 需要 Cotlet API 密钥（在 `https://cotlet.dev/app` 获取），并以环境变量 `COTLET_API_KEY` 注入。网关配置中仅使用 `env:COTLET_API_KEY` 占位，不包含实际凭据。
- 未设置密钥或密钥无效时，上游会返回错误文本，适配器会转换为 `OBJECT_AUTH_REQUIRED`；其他上游错误转换为普通读取失败。
- 将 `gateway.yaml` 片段合并到网关配置，并加载本适配器的 `index.mjs`，确保运行环境可访问 `https://cotlet.dev/mcp/v1`。

## 未实测说明

- 本文档依据提供的公开 README、注册信息与工具名称整理，未在真实 Cotlet 账号下验证 `heartbeat_status` 的具体返回字段。
- 因返回结构未公开，适配器在收到纯文本状态时会原样放入 `message` 字段，以便冷启动解析不失败；字段语义以上游实际返回为准。
