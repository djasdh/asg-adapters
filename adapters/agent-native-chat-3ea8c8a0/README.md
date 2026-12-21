# Agent-Native Chat 业务适配器

## 身份与平台

- 适配器标识（adapterId）：`agent-native-chat-3ea8c8a0`
- 上游平台/服务：Agent-Native Chat MCP，远端地址为 `https://starter.agent-native.com/mcp`
- 平台名称与适配器标识相互独立：平台是 Agent-Native Chat，适配器标识只用于本扩展包与网关私有绑定。

## 业务输入与输出

### 1. 搜索会话线程

- 业务输入：`query` 关键词；运行时同时接受 `options.recallLimit` 作为召回数量上限，并遵循 `options.signal` 的取消语义。
- 业务输出：搜索运行结果 `{ ok, latencyMs, results }`。成功时 `results` 中的每一项包含：
  - `ref`：可直接读取的 `agent-native-chat-3ea8c8a0@thread=<id>` 地址；
  - `text`：标题与摘要组成的单行文本，便于上游检索结果直接展示。
- 搜索行为：调用上游列表工具取得线程集合，在适配器内按关键词对标题、摘要、描述、最近消息与消息正文做本地过滤，再按 `recallLimit` 截断。检索结果只返回候选引用，不预取线程详情。

### 2. 读取指定会话线程

- 业务输入：`agent-native-chat-3ea8c8a0@thread=<id>` 地址，或直接传入 `thread=<id>` 部分。
- 业务输出：`{ type: "thread", data }`，其中 `data` 为上游返回的线程对象，保留上游字段及消息等关联内容。
- 冷启动：仅凭地址中的 `thread` 标识即可调用上游读取工具，不依赖之前的搜索、工具列表、会话或对话状态。
- 错误：地址格式错误抛出 `OBJECT_INVALID_REF`；上游表示不存在时抛出 `OBJECT_NOT_FOUND`；上游要求认证时抛出 `OBJECT_AUTH_REQUIRED`。

## 上游工具与中间转换

| 业务能力 | 网关私有源 | 上游工具 | 参数与转换 |
| --- | --- | --- | --- |
| 搜索会话线程 | `agent_native_chat_list_threads` | `list-threads` | 以空参数读取线程列表；兼容上游返回数组或 `threads`、`items`、`results`、`records`、`data` 等集合字段；适配器本地过滤并生成 `ref` 与单行 `text`。 |
| 读取指定线程 | `agent_native_chat_get_thread` | `get-thread` | 从地址解析并解码 `thread` 标识，转换为上游所需参数 `threadId`；校验返回对象后原样放入 `data`。 |

响应解析优先读取 MCP 的 `structuredContent`；缺失时解析 `content` 中的文本 JSON。上游工具返回 `isError` 时按失败处理，不把错误文本当作业务对象。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一 V1 扩展包目录。
2. 在网关中加载扩展包，并确保 `gateway.yaml` 中的两个私有 MCP 源已注册到 `extensions.agent-native-chat-3ea8c8a0.mcp_sources`。
3. 网关按 `index.mjs` 导出的 `resolve` 分发 `thread` 对象读取，并按 `engine.runtime.search` 执行搜索。

## 凭据要求与未实测说明

- 所给上游清单只提供了远端地址 `https://starter.agent-native.com/mcp`，未提供认证头或登录流程。当前 `gateway.yaml` 按公开只读访问配置，不包含任何实际凭据。
- 如果目标部署要求登录或 Token，应在 `gateway.yaml` 的远端 `transport.headers` 中使用 `env:AGENT_NATIVE_CHAT_TOKEN` 这类环境变量占位，不要把凭据写入文件。
- 本次未在运行环境中连接远端 MCP 进行实际工具调用，因此未实测 `list-threads`、`get-thread` 的工具名、参数名与返回字段是否与当前部署完全一致；部署时应以远端实际 `tools/list` 和一次只读调用结果为准，如有差异仅需调整 `gateway.yaml` 的绑定名与 `index.mjs` 的参数映射。
- 清单中的 `thread=chat-welcome` 是地址格式示例；实际可用线程标识应以搜索返回的 `ref` 或真实会话 ID 为准。
