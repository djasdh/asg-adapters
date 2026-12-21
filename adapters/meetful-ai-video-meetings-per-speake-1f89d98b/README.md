# Meetful 只读对象适配器

## 适配器身份

- adapterId：`meetful-ai-video-meetings-per-speake-1f89d98b`
- 上游 MCP：`https://meetful.com/mcp`，Streamable HTTP。
- 上游仓库：`FlicLabs/meetful-mcp`，材料标注上游版本 `1.1.0`。
- 搜索运行时的身份固定为 `id=gateway.search:meetful`、`group=gateway.search`、`name=meetful`；`gateway.yaml` 的扩展键严格使用完整的 adapterId。

## 业务输入

- 搜索：一个非空查询字符串 `query`。候选数量由 `options.recallLimit` 控制，限制在 1 到 50，默认 10。
- 对象读取：直接给出广告中的完整 ref，适配器不要求先调用搜索。
  - `meetful-ai-video-meetings-per-speake-1f89d98b@transcript=<会议标识或会议链接>`
  - `meetful-ai-video-meetings-per-speake-1f89d98b@note=<会议标识或会议链接>`
  - `meetful-ai-video-meetings-per-speake-1f89d98b@task=<任务标识>`
  - `meetful-ai-video-meetings-per-speake-1f89d98b@collection=tasks`
- 地址中 `=` 后的业务标识使用 `encodeURIComponent` 编码；`resolve` 只处理网关去掉首个 `@` 后的部分。

## 对象、输出与上游工具

### transcript

- 读取工具：`get_transcript`，参数为 `{ meeting: <解码后的业务标识> }`。
- 输出：`{ type: "transcript", data, links: { note: { ref, text } } }`。
- `data` 保留上游返回的 JSON 对象；若上游返回字符串则包装为 `{ text }`，若返回数组则包装为 `{ items }`。
- `links.note` 指向同一会议标识的 `note` 对象，不预取笔记。

### note

- 读取工具：`get_notes`，参数为 `{ meeting: <解码后的业务标识> }`。
- 输出：`{ type: "note", data, links: { transcript: { ref, text } } }`。
- `links.transcript` 指向同一会议标识的 `transcript` 对象，不预取转录。

### task

- 读取工具：`get_task`，参数为 `{ task: <解码后的任务标识> }`。
- 输出：`{ type: "task", data }`，`data` 为上游任务对象。

### collection（仅 `collection=tasks`）

- 读取工具：`my_tasks`，参数为 `{ all: true }`。
- 输出：`{ type: "collection", data: { items: [{ ref, text }] } }`，每个可识别任务标识的条目转换成 `task` 引用。
- 任务数组从上游响应的 `results`、`matches`、`meetings`、`transcripts`、`tasks`、`items`、`hits`、`data` 等字段中识别；不能识别的条目不会伪造引用。
- 任务标识依次从 `task`、`task_id`、`taskId`、`id`、`ref`、`link`、`url` 及嵌套对象中提取；展示文本取标题、请求、状态、负责人等字段。

## 搜索

- 对外提供一个搜索能力，不把上游工具逐个暴露。
- 实现调用 `search_meetings`，参数为 `{ query, limit }`，其中 `limit` 来自 `recallLimit`。
- 候选数组从响应中的常见数组字段递归识别；每条候选从 `meeting`、`meeting_id`、`meetingId`、`meeting_link`、`meetingLink`、`meeting_url`、`meetingUrl`、`room`、`room_id`、`roomId`、`call`、`call_id`、`callId`、`link`、`url` 或末级 `id` 中提取会议标识。
- 返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`，`ref` 为完整 `transcript` 地址；`text` 合并标题、摘要、发言人、时间戳等字段并折叠为单行，限制长度。
- 缺少候选数组时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`；空查询直接失败。

## 中间转换与错误

- `index.mjs` 直接通过 `ctx.mcp.call` 只读调用上游，没有第三方依赖。
- 优先读取 `structuredContent`；否则读取第一个文本 content 并尝试 `JSON.parse`，解析失败则包装为 `{ text }`。
- 上游 `isError` 或调用异常会转为错误：包含登录、授权、令牌、401 等关键词时标记 `OBJECT_AUTH_REQUIRED`；包含未找到、404 等关键词时标记 `OBJECT_NOT_FOUND`；其余为 `UPSTREAM_ERROR`。搜索运行时把这些错误折叠为 `ok:false`。
- 地址格式错误或编码错误抛出 `OBJECT_INVALID_REF`。
- 没有实际读取视频、价格或报价数据：材料中没有可核实的 `video`、`price` 读取工具和字段映射，因此没有声明对应对象。

## 部署与凭据要求

- `gateway.yaml` 将上述 5 个上游工具分别绑定为 `adapter_only` 私有源，并全部列入扩展的 `mcp_sources`。
- 传输方式为远端 HTTP，地址固定为 `https://meetful.com/mcp`。请求头只使用环境变量占位 `env:MEETFUL_AUTHORIZATION`，不包含任何密钥。
- `MEETFUL_AUTHORIZATION` 应设置为完整的 `Bearer <token>` 值。按上游说明，个人录制、转录、笔记、任务和日历读取需要连接 Meetful 账号；令牌可在 `https://meetful.com/connect` 获取，或使用只读/草稿的 `https://meetful.com/mcp/core` 配置。未设置或令牌无效时，上游会返回授权错误，适配器映射为 `OBJECT_AUTH_REQUIRED`。
- 上游说明公开预订可用性和匿名房间工具不需要凭据，但材料没有给出具体的公开预订链接，所以本适配器没有暴露 `find_times`，也没有伪造匿名示例。

## 未实测与示例说明

- 没有可用的 Meetful 账号令牌，本适配器未对真实上游执行搜索、转录、笔记、任务或集合读取。
- 材料只给出了工具名、参数名和自然语言说明，没有给出完整的响应 JSON Schema。候选数组、会议标识和任务标识的字段提取采用宽松兼容策略；若真实响应使用其他字段名，搜索候选或任务列表可能为空，或返回“无法识别”错误，需要根据真实响应补充字段名。
- 清单中的 `examples` 是地址格式示例。材料中没有提供任何真实会议标识或任务标识，因此 `weekly-sync` 和 `task-id` 需替换为实际业务标识后才能成功读取；`collection=tasks` 不依赖具体业务标识，但仍需要有效凭据。
