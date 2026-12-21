# cl-d-503c9d5d — CLōD 只读目录与账户适配器

- 适配器 ID：`cl-d-503c9d5d`
- 上游平台：`io.clod/clod`（CLōD）
- 上游 MCP 端点：`https://api.clod.io/mcp`
- 适配器身份与平台身份分离；本包只暴露只读业务对象，不暴露生成、创建、撤销、充值等写操作或计费操作。

## 业务输入

所有输入都是可直接冷启动读取的对象地址，不依赖先搜索、工具列表、会话或历史对话。

| 对象地址 | 业务含义 | 调用者参数 |
| --- | --- | --- |
| `cl-d-503c9d5d@catalog=models` | 读取模型目录 | 无 |
| `cl-d-503c9d5d@catalog=keys` | 读取当前账户的 API 密钥目录 | 无 |
| `cl-d-503c9d5d@balance=current` | 读取当前账户余额 | 无 |
| `cl-d-503c9d5d@billing=current` | 读取当前账户账单摘要 | 无 |
| `cl-d-503c9d5d@usage=current` | 读取当前 Full-preset 密钥的用量 | 无 |

目录条目没有独立地址，按契约作为行内数据放在专用目录对象的 `data.items` 中；因此不生成不可解析的条目 ref。所有对象均不返回 `links`，不预取关联对象或后续页。

## 业务输出

### `catalog`

```json
{
  "type": "catalog",
  "data": {
    "kind": "models",
    "count": 1,
    "items": []
  }
}
```

- `kind`：`models` 或 `keys`。
- `count`：上游目录条目数量。
- `items`：上游返回的目录条目原样数组，每项为对象。
- `catalog=models` 对应模型目录；`catalog=keys` 对应密钥目录。密钥目录可能包含密钥名称、前缀、权限、预算等敏感元数据，本适配器不做额外脱敏，调用方应按敏感数据管理。

### `balance`、`billing`、`usage`

```json
{
  "type": "balance",
  "data": {}
}
```

- `data` 为上游工具返回的对象，字段以 CLōD 实际响应为准。
- 若上游响应不是对象，返回 `OBJECT_INVALID_RESPONSE`，不把错误文本或空壳当对象。

### 错误

- `OBJECT_INVALID_REF`：地址不在允许列表。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明需要认证或密钥无效。
- `OBJECT_UPSTREAM_ERROR`：上游工具返回 `isError`，或 MCP 调用本身失败。
- `OBJECT_INVALID_RESPONSE`：上游返回为空、不是 JSON、不是预期对象/目录数组。

## 上游工具与中间转换

| 业务对象 | 上游只读工具 | 参数 | 中间转换 |
| --- | --- | --- | --- |
| `catalog=models` | `list_models` | `{}` | 解析 MCP 结果，从 `structuredContent` 或文本 JSON 中提取目录数组，校验条目为对象后包装为 `{kind:"models",count,items}` |
| `catalog=keys` | `list_keys` | `{}` | 同上，`kind` 为 `"keys"` |
| `balance=current` | `get_balance` | `{}` | 解析 MCP 结果并校验为对象，原样作为 `data` |
| `billing=current` | `get_billing_summary` | `{}` | 解析 MCP 结果并校验为对象，原样作为 `data` |
| `usage=current` | `get_usage` | `{}` | 解析 MCP 结果并校验为对象，原样作为 `data` |

解析规则：

1. 只通过 `ctx.mcp.call(tool, {})` 访问上游，不直接发 HTTP 请求。
2. 若 `result.isError`，读取 `content` 中的文本并抛出带错误码的异常。
3. 优先使用 `result.structuredContent`；否则把 `content` 中的文本拼接后按 JSON 解析。
4. 目录工具的结果可以是数组，也可以是含 `data`、`items`、`models`、`keys` 或 `results` 数组的对象；数组元素必须是非空对象。
5. 单对象工具的结果必须是对象；数组、空值或标量视为无效响应。

没有内部 ID 到业务参数的转换，没有分页参数，没有搜索预取，也没有任何生成、创建、撤销或充值调用。

## 搜索能力

本包未声明 `provides:["search"]`，也未导出 `engine`。原因是当前证据只足以把模型和密钥作为目录整体读取，且无法给出一个已证实存在、可冷启动读取的独立模型或密钥示例地址；不伪造模型 ID 或密钥 ID 来制造可搜索的独立对象。Agent 可直接读取 `catalog=models` 或 `catalog=keys` 后，在 Python 中筛选、组合和分析。

## 部署

将 `gateway.yaml` 中的片段合并到网关配置，并确保扩展键与 manifest 的 `id` 完全一致，均为 `cl-d-503c9d5d`。所有私有上游绑定都标记为 `adapter_only: true`，且每个上游工具单独绑定一个实例：

- `clod_list_models`
- `clod_list_keys`
- `clod_get_balance`
- `clod_get_billing_summary`
- `clod_get_usage`

远端传输使用 Streamable HTTP，地址为 `https://api.clod.io/mcp`，通过 `x-api-key` 请求头传递 API 密钥。该请求头值只使用 `env:CLOD_API_KEY` 占位，不在配置或代码中写入实际凭据。

## 凭据要求

- 需要设置环境变量 `CLOD_API_KEY`，值为 CLōD API 密钥原文；网关会把它作为 `x-api-key` 发送。
- CLōD 上游同时支持 `Authorization: Bearer <API_KEY>` 或 `x-api-key`。本包选择 `x-api-key`，以避免在网关配置中手工拼接 `Bearer ` 前缀。
- 上游支持交互式 OAuth 登录，但本片段使用 API 密钥请求头；如果部署环境只能使用 OAuth 而不能提供 API 密钥，需要网关自身具备 OAuth 能力，本包未实现也未验证该路径。
- `get_usage` 只在 Full-preset 密钥下可用；其他密钥可能返回上游错误。
- `list_keys`、`get_billing_summary` 等能力受密钥权限和账户状态影响。余额不足、预算用尽、权限不足或未认证时，上游错误会转为适配器错误，不会被伪装成空对象。
- 文档说明 `GET https://api.clod.io/v1/models` 无需密钥即可读取公开模型目录，但本适配器按约束只允许通过 `ctx.mcp.call` 访问上游，不能直接调用该 HTTP 端点。因此本包没有已验证的无凭据 MCP 示例：未携带密钥时，远端 MCP 端点会要求 OAuth 或返回 401。若网关支持该端点的 OAuth 流程，可在部署时去掉密钥请求头，但此路径未实测。

## 未实测情况

- 本包未在真实 CLōD MCP 服务上执行联调，未使用任何实际凭据。
- 证据只给出了工具名称和功能说明，没有给出每个 MCP 工具的完整输入/输出 Schema。因此实现只调用无需业务参数的工具，并对常见响应包装做兼容解析；若上游实际返回嵌套更深的目录结构或非对象单值，会以 `OBJECT_INVALID_RESPONSE` 失败，而不是猜测字段继续解析。
- 未暴露 `get_video`：虽然文档说明它是异步视频任务的读取工具，但证据未给出其参数名和输出 Schema，无法在不猜测接口的前提下提供可冷启动的视频对象。
- 未暴露 `generate_image`、`generate_video`、`text_to_speech`、`generate_music`、`convert_voice`、`edit_video`、`transcribe`、`embeddings`、`chat_completion`、`estimate`、`create_key`、`revoke_key`、`create_topup_link`：这些是生成、写入、计费或需要未证实参数的操作，不属于本只读适配器范围。
- 未实现分页；当前证据未显示 `list_models` 或 `list_keys` 支持分页参数，若上游目录很大，由调用方自行处理单次响应。
- 未验证 `get_billing_summary` 与 `get_usage` 在所有密钥预设下的可用性；实际部署前应使用目标账户密钥验证。
