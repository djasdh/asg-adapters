# Agent Loadout 适配器（agent-loadout-7d0edf92）

## 身份与范围

- 适配器 ID：`agent-loadout-7d0edf92`。
- 上游平台：Agent Loadout，MCP Registry 名称 `com.agentloadout/agent-loadout`。
- 上游远端地址：`https://mcp.agentloadout.com/mcp`，Streamable HTTP。
- 本适配器仅实现材料中明确出现的 `account_status` 工具，对应业务对象 `account`。
- 未实现 `agency`、`contact`、`map`，也未实现搜索。原因是节选没有给出这些对象的工具名、参数结构、标识规则、响应 Schema 或搜索入口；按约束不猜测上游接口、不伪造 ID、不以空壳数据冒充对象。

## 业务输入与输出

| 能力 | 业务输入 | 业务输出 |
| --- | --- | --- |
| 读取当前账户状态 | 地址 `agent-loadout-7d0edf92@account=me` | `{ type: "account", data: {...} }` |

- 地址只接受 `account=me`；`me` 由适配器解释为当前凭据对应的账户。调用者不需要先获取任何内部 ID。
- 成功时，`data` 优先采用 MCP 返回的 `structuredContent`。
- 没有 `structuredContent` 时，读取首个文本内容并尝试解析为 JSON；纯文本包装为 `{ text: "..." }`；非对象 JSON 值包装为 `{ value: ... }`。
- 无效地址抛出 `OBJECT_INVALID_REF`。
- 认证失败抛出 `OBJECT_AUTH_REQUIRED`。
- 上游返回错误或调用失败抛出 `OBJECT_UPSTREAM_ERROR`。
- 上游无有效内容抛出 `OBJECT_UPSTREAM_INVALID`。
- 该对象为单例，不提供 `links`。

## 上游工具及中间转换

| 网关源 | 上游工具 | 上游参数 | 中间转换 |
| --- | --- | --- | --- |
| `agent_loadout_account_status` | `account_status` | `{}` | 校验 `account=me`；调用工具；将 `isError`、传输异常及认证错误转换为适配器错误码；从 `structuredContent` 或文本内容提取账户状态 |

`account_status` 是材料中给出的连通性检查工具，文档说明它返回用户套餐和积分余额。由于节选没有给出具体字段名，`account` 的 Schema 只声明为对象并允许任意字段，没有虚构 `plan`、`credits` 等字段名。

## 部署与凭据

- 上游是托管远端 MCP，不需要本地 `npx`、stdio 进程或代码克隆。
- 网关运行环境需要能访问 `https://mcp.agentloadout.com/mcp`。
- 上游需要 Loadout 账户登录：支持交互式 OAuth，或使用账户中创建的 API key。
- 静态网关配置只支持 API key 方式。在 Loadout 账户创建 API key 后，将环境变量 `LOADOUT_API_KEY` 设置为完整的 `Authorization` 头值，例如 `Bearer <你的 Loadout API key>`。
- `gateway.yaml` 只保留 `env:LOADOUT_API_KEY` 占位，不包含实际凭据。
- 如果只能使用 OAuth 且网关不支持交互式 OAuth，则当前配置无法完成认证。
- 文档说明新账户有 100 免费积分；未说明 `account_status` 本身是否计费。
- 适配器只读调用 `account_status`，不执行写入或任务运行。

## 未实测与限制

- 未使用真实凭据执行，也没有在目标网关中加载验证。
- 未实测 `account_status` 的实际响应字段、是否同时返回 `structuredContent`、错误文本格式以及 401 的具体呈现方式。
- 认证失败识别依赖状态码和错误文本启发式规则；若网关将认证错误包装成其他形式，可能需要调整。
- `account_status` 以空对象 `{}` 调用，符合 MCP 无参数工具的常规调用方式；节选未提供其输入 Schema，若上游拒绝空参数需修正。
- `agency`、`contact`、`map` 和搜索能力均未实现，因此也没有对应的实测结果。
