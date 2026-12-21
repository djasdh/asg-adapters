# Mazer by TripMazer 适配器（mazer-by-tripmazer-c961f5f8）

## 身份与边界

- 适配器 ID：`mazer-by-tripmazer-c961f5f8`。
- 上游平台：TripMazer 托管服务 `com.tripmazer/mazer`（MCP Registry 名称 `com.tripmazer/mazer`，网站标题 `Mazer by TripMazer`）。
- 上游版本证据：`server.json` 标注 `1.0.2`，代码仓库 `tripmazer/mazer-mcp`，提交 `a20385b912067db0cb2d626a1ac1b8e0b4085392`。
- 上游地址：`https://mcp.tripmazer.com/mcp`，传输方式为 Streamable HTTP。
- 本适配器只负责通过 `job_status` 读取已知作业，不创建、不恢复、不取消任何作业，也不发起电话、消息或邮件等现实动作。
- 不提供搜索：材料中没有可按关键词检索作业的工具或参数，因此 `provides` 为空，不导出搜索运行时。作业 ID 必须由调用者从 Mazer 控制台、其他客户端或此前已存在的业务记录中获得。

## 业务输入

唯一业务对象为 `job`，引用格式：

```text
mazer-by-tripmazer-c961f5f8@job=<job_id>
```

`<job_id>` 是上游作业 ID，材料给出的格式以 `job_` 开头，例如 `job_example`。解析时只接受：

```text
job=job_<由字母、数字、点、下划线、波浪线或连字符组成的 ID>
```

非法地址抛出 `OBJECT_INVALID_REF`。`job_example` 只是格式示例，不是上游真实作业；要实际读取，必须替换为账号下真实存在的作业 ID，否则上游会按不存在处理。

## 业务输出

成功时返回：

```json
{
  "type": "job",
  "data": {
    "job_id": "job_...",
    "kind": "trip_reel",
    "status": "succeeded",
    "result": {},
    "error": null
  }
}
```

字段说明：

| 字段 | 含义 |
| - | - |
| `job_id` | 上游作业 ID，必须与请求的 ID 一致 |
| `kind` | 作业类型，例如 `trip_reel`、`booking_documents`、`watch_trip` |
| `status` | `queued`、`running`、`succeeded` 或 `failed` |
| `result` | 作业成功后的结果；不同 `kind` 的结构不同，本适配器不裁剪、不改写 |
| `error` | 作业失败时的错误信息；成功时通常为 `null` |

这是作业的当前快照。`queued`、`running` 表示尚未完成，需要稍后再次读取；`failed` 表示作业存在但执行失败，仍作为 `job` 对象返回。`result` 和 `error` 的内部结构材料没有给出统一定义，因此不在 manifest Schema 中强行约束，也不将其解释为独立对象。本对象不声明 `links`，因为材料没有给出可从作业稳定推导出的关联对象地址。

材料中列出的上游领域对象标签是 `document`、`flight`、`short-video`，但它们对应的工具 `booking_documents`、`watch_trip`、`trip_reel` 等属于创建或触发作业的写操作，且结果由作业承载。只读且可凭已知 ID 直接读取的对象是 `job`，因此本适配器只暴露该对象，不把写工具包装成读取能力。

## 上游工具与中间转换

只调用一个上游工具：

| 上游工具 | 调用参数 | 用途 |
| - | - | - |
| `job_status` | `{ "job_id": "<job_id>" }` | 按作业 ID 返回作业状态和结果 |

处理流程：

1. 从业务地址 `job=<job_id>` 中解析并校验作业 ID。
2. 直接调用 `ctx.mcp.call('job_status', { job_id })`，不先调用列表、搜索或其他工具。
3. 若调用抛出异常或返回 `isError: true`，按错误文本映射为适配器错误，不把错误响应包装成对象。
4. 成功时优先读取 `structuredContent`；若不存在，则解析 `content` 中的文本 JSON。
5. 校验响应：必须是对象，`job_id` 存在且与请求一致，`kind` 为非空字符串，`status` 属于文档列出的四种状态。
6. 原样返回作业数据，不预先读取 `result` 中可能涉及的文档、航班或视频资源。

错误码：

| 错误码 | 触发条件 |
| - | - |
| `OBJECT_INVALID_REF` | 业务地址不是 `job=job_...` 格式 |
| `OBJECT_AUTH_REQUIRED` | 上游提示 401、403、缺少凭据、API key 或 OAuth 等问题 |
| `OBJECT_NOT_FOUND` | 上游提示 404、not found 或作业不存在 |
| `OBJECT_READ_FAILED` | 其他上游错误、调用异常、空响应、非 JSON、字段缺失或 ID 不匹配 |

上游错误分类依据错误文本关键词；若上游调整错误文案，分类可能需要同步调整，但不会把失败响应当作正常作业返回。

## 凭据与访问条件

- 上游要求认证。材料说明支持两种方式：TripMazer 账号的 OAuth 2.1（带 PKCE 和动态客户端注册），或把 Mazer API key 作为 Bearer token 发送。
- 本网关片段采用固定的 `Authorization` 头，因此按 API key 方式配置，不实现 OAuth 登录流程。
- 部署时设置环境变量 `TRIPMAZER_AUTH_HEADER`，其值为完整的 HTTP 头值，格式为 `Bearer <API key>`。仓库和本文档不包含任何实际 key。
- 可使用测试 key（材料示例前缀 `tm_test_`）免费验证读取流程；测试 key 返回样例或模拟作业，真实 key 访问账号真实数据并受额度与计费规则约束。读取状态本身不创建作业，但账号权限和 key 是否有效仍决定能否访问指定作业。
- 材料说明每个 key 约每分钟 120 次请求；请求超过日花费上限时新作业可能得到 `402 daily_cap_reached`。本适配器只读作业，不处理充值和额度管理。
- 没有无需凭据即可读取的公开工具；未配置有效凭据时会得到 `OBJECT_AUTH_REQUIRED` 或读取失败。

## 部署

`gateway.yaml` 中：

- 绑定实例名 `mazer_job_status`，仅绑定原生工具 `job_status`，标记 `adapter_only: true`。
- 传输使用远端 Streamable HTTP：`https://mcp.tripmazer.com/mcp`，无需 `npx`、本地包或本地进程。
- 超时设为 30 秒。
- 扩展键严格使用适配器 ID `mazer-by-tripmazer-c961f5f8`，`mcp_sources` 仅包含 `mazer_job_status`。

部署前需由网关环境注入 `TRIPMAZER_AUTH_HEADER`。该环境变量的值是完整认证头，不是裸 key；请勿把真实值提交到仓库。

## 示例

```text
mazer-by-tripmazer-c961f5f8@job=job_example
```

调用效果（示意，非真实响应）：

```json
{
  "type": "job",
  "data": {
    "job_id": "job_example",
    "kind": "trip_reel",
    "status": "queued",
    "result": null,
    "error": null
  }
}
```

真实使用时请替换为账号下实际存在的作业 ID。

## 未实测情况

- 当前没有可用的 TripMazer 凭据，未对 `https://mcp.tripmazer.com/mcp` 做过在线调用；因此没有验证具体账号下的作业 ID、真实 `result`/`error` 子结构、真实错误文案以及限流表现。
- 材料节选没有给出 `job_status` 的输入 JSON Schema。本实现使用的参数名 `job_id` 依据材料中的响应字段 `job_id` 和“按作业 id 读取”的描述；若实际工具 Schema 使用其他参数名，需要以官方工具 Schema 为准调整调用参数。
- manifest 中的示例 ID `job_example` 只说明地址格式，不是已存在的作业，直接调用通常会得到 `OBJECT_NOT_FOUND`；在提供真实作业 ID 和有效凭据之前，不能视为可成功读取的在线示例。
- 未实现搜索，也未把任何创建作业的工具暴露为业务能力。
