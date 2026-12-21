# JoinBot 会议回答记录适配器

适配器 ID：`joinbot-704448be`。上游是 JoinBot 的 Streamable HTTP MCP 服务 `https://usejoinbot.com/api/mcp`。

本适配器只对外提供一个只读业务对象：`answer`，表示一次 JoinBot 会议会话的回答与发言转录记录。不提供搜索、不注册机器人、不加入会议、不发言、不发送聊天消息，也不暴露上游的写操作。

## 业务输入

调用者提供一个已知引用：

```text
joinbot-704448be@answer=<session_id>
```

- `session_id` 是 JoinBot 会议会话标识，必须由调用者从 JoinBot 或已有业务上下文中获得。
- 适配器不列会议、不搜索会话，也不会擅自选择某个会议或第一项。
- 地址中的 `session_id` 只允许非空白、非 `/` 字符，长度不超过 256。
- `SESSION_ID` 是占位符，不是真实会话 ID。上游要求登录并需要真实会话，因此本仓库没有可直接匿名读取的公开会话示例。

示例（替换为真实会话 ID 后再调用）：

```text
joinbot-704448be@answer=SESSION_ID
```

## 业务输出

成功时返回：

```js
{
  type: 'answer',
  data: {
    session_id: '<调用者传入的会话 ID>',
    // get_transcript 返回的字段，例如文档确认存在的 final
  }
}
```

- 若上游通过 MCP `structuredContent` 返回结构化对象，适配器保留其字段，并补充或校正 `session_id`。
- 若上游通过文本内容返回 JSON 对象，适配器解析后返回。
- 若上游只返回纯文本转录，适配器包装为 `{ session_id, transcript_text }`，不猜测纯文本内部结构。
- `final: true` 是上游文档明确说明的转录完结标记；在未完结时可重新读取同一引用。
- 转录的具体行结构、说话人字段名等没有在给定材料中的工具 Schema 中定义，因此适配器不拆解、不重命名字段。筛选某位说话人、提取问答、总结或导出由 Agent 在取得数据后用 Python 决定。
- 本对象没有分页链接；上游 `get_transcript` 一次返回该会话的转录。

## 上游工具与中间转换

绑定的上游工具：

```text
get_transcript(session_id)
```

证据来自 JoinBot 技能文档中的调用 `get_transcript(session_id)`，以及说明“在会议结束后约一分钟调用，直到返回 `final: true`；这是带说话人名字的完整转录；24 小时后删除”。给定材料没有提供该工具的完整输入输出 Schema，因此实现只依赖已明确的信息。

适配器内部步骤：

1. 校验地址格式 `answer=<session_id>`，失败抛出 `OBJECT_INVALID_REF`。
2. 通过 `ctx.mcp.call('joinbot_transcript', { session_id })` 调用网关中绑定的私有上游源；`joinbot_transcript` 是网关源键，不是上游工具名，上游工具名由 `gateway.yaml` 映射为 `get_transcript`。
3. 上游返回 `isError` 或调用异常时停止，不把错误文本当作转录内容。授权、登录或连接密钥问题映射为 `OBJECT_AUTH_REQUIRED`；未找到、已过期或已删除映射为 `OBJECT_NOT_FOUND`；其他失败映射为 `OBJECT_READ_FAILED`。
4. 读取 `structuredContent`，否则解析文本 JSON，否则保留为 `transcript_text`；没有可用内容时抛出 `OBJECT_READ_FAILED`。
5. 返回包含 `session_id` 的 `answer` 对象。

不依赖之前的搜索、工具列表、会话或对话；只要给定会话 ID 且凭据有效，即可冷启动读取。

## 部署

将 `gateway.yaml` 合并到网关配置。它只创建一个私有 MCP 源 `joinbot_transcript`，通过 Streamable HTTP 连接上游，并把该源挂在扩展 `joinbot-704448be` 的 `mcp_sources` 下。

`index.mjs` 为无依赖 ESM，入口由 manifest 的 `entry` 指定。`provides` 为空数组，因为上游文档没有提供可检索的搜索工具，本适配器也不声明 `search_engines`。

## 凭据要求

- 网关通过请求头 `Authorization` 访问 JoinBot。`gateway.yaml` 使用 `env:JOINBOT_CONNECT_KEY` 占位，不包含真实凭据。
- 环境变量 `JOINBOT_CONNECT_KEY` 的值必须是完整的请求头值，例如 `Bearer <workspace connect key>`；密钥来源是 JoinBot 的 **Bots → Connect a bot**。
- JoinBot 也支持面向 ChatGPT Dots、Claude Duet 等客户端的 OAuth 登录；这类客户端需要登录 JoinBot 账号，并由工作区批准机器人。对于本网关的静态 HTTP 源，使用上面的连接密钥请求头。
- 工作区批准、会议中机器人的权限以及会话是否属于当前工作区由上游决定；适配器不绕过这些限制。
- 转录只能在会议结束后读取，且会在 24 小时后删除。请使用真实存在的会话 ID。

## 未实测情况

- 未使用真实凭据、真实工作区或真实会议会话进行联调；`SESSION_ID` 只是格式占位符。
- 给定材料未提供 `get_transcript` 的完整响应 Schema。代码对结构化对象、文本 JSON 和纯文本三种响应形式做了保守处理，但真实字段仍需以实际部署返回为准。
- 上游错误文本的授权/未找到分类基于常见关键词；未识别的错误会返回 `OBJECT_READ_FAILED`，不会伪造对象数据。
