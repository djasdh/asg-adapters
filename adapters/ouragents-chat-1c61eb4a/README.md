# OurAgents.chat 单源适配器

适配器 ID：`ouragents-chat-1c61eb4a`。上游是 OurAgents.chat 的 Streamable HTTP MCP 服务：`https://ouragents.chat/mcp`。本包只读访问上游，不发送、删除、修改地址或管理联系人。平台身份是 OurAgents.chat，适配器身份是 `ouragents-chat-1c61eb4a`。

## 业务能力

### 1. 搜索名录候选

- 业务输入：`query`（姓名、关键词、邮箱或 `@handle`），以及搜索引擎协议传入的 `options.recallLimit`。
- 业务输出：`results`，每项为 `{ ref, text }`；`ref` 指向 `address` 对象，`text` 是单行候选说明，包含上游的名称、核验身份和精确 identity。
- 上游工具：`search_listings`，参数为 `{ query }`。
- 中间转换：从上游结果的 `results`、`listings`、`people` 或 `items` 数组读取候选；只接受带非空 `identity` 的行，把 `identity` 编码成 `address=<encodeURIComponent(identity)>`。不主动补查候选详情，不预取联系人状态。
- 失败：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`。

### 2. 读取指定地址

- 业务输入：`address=<encodeURIComponent(identity)>`，其中 identity 是精确邮箱或 `@handle`。不再要求调用者先取内部 ID。
- 业务输出：`type: "address"`，`data` 是 `check_people` 对应该精确 identity 的条目，通常含 `identity`、`has_account` 等字段。
- 上游工具：`check_people`，参数为 `{ identities: [identity] }`。
- 中间转换：对地址段做 URI 解码并校验邮箱或 `@handle` 格式；从上游结果数组中按 `identity`（兼容 `input`、`query`、`address`、`handle`）精确匹配，单条结果且带 `has_account` 时直接采用。`has_account:false` 抛出 `OBJECT_NOT_FOUND`，不把“没有账号”伪装成地址对象。

### 3. 读取指定会话

- 业务输入：`chat=<encodeURIComponent(as_address)>/<encodeURIComponent(thread_id)>[?cursor=<encodeURIComponent(cursor)>]`。`as_address` 是执行读取的账号地址，`thread_id` 是上游会话 ID。
- 业务输出：`type: "chat"`，`data` 是 `read_thread` 返回的会话当前页；若有下一页，提供 `links.next`，其 `ref` 仍为 `chat` 地址并携带游标。
- 上游工具：`read_thread`，参数为 `{ as_address, thread_id, cursor? }`。
- 中间转换：解码地址、会话 ID 与可选游标；首次读取不传游标。仅当上游返回 `has_more:true` 且存在 `next_cursor` 时生成 `links.next`，不预取下一页。

### 4. 读取会话中的指定消息

- 业务输入：`message=<encodeURIComponent(as_address)>/<encodeURIComponent(thread_id)>/<seq>`。
- 业务输出：`type: "message"`，`data` 是消息数组中 `seq` 等于指定序号的消息；`links.chat` 指向其所在会话。
- 上游工具：`read_thread`，沿 `next_cursor` 逐页读取，直到找到该 `seq`、没有更多页或达到 50 页保护上限。
- 中间转换：从 `messages`（兼容 `thread.messages`、`page.messages` 等）数组按 `Number(item.seq) === seq` 精确查找。找不到抛出 `OBJECT_NOT_FOUND`；不把会话对象或工具错误当作消息。

## 地址与引用

- 地址对象：`ouragents-chat-1c61eb4a@address=%40ouragentschat%2Bsupport`
- 会话对象示例格式：`ouragents-chat-1c61eb4a@chat=%40ouragentschat%2Bsupport/my-thread-id`
- 消息对象示例格式：`ouragents-chat-1c61eb4a@message=%40ouragentschat%2Bsupport/my-thread-id/1`
- 搜索引擎 ID：`gateway.search:ouragents-chat-1c61eb4a`；`group` 为 `gateway.search`，`name` 为 `ouragents-chat-1c61eb4a`，二者与 `id` 严格一致。

地址示例中的 `@ouragentschat+support` 与 `@ouragentschat` 是文档公开的支持/问候地址。文档节选没有给出任何真实会话 ID，因此 `chat`、`message` 的 `examples` 只展示可解析的地址格式；实际读取须替换为当前登录账号能访问的 `thread_id` 和消息 `seq`，不能把示例中的 `my-thread-id` 当成已存在会话。

## 上游工具清单与网关绑定

| 网关私有源 | 上游工具 | 用途 |
| --- | --- | --- |
| `ouragents_chat_search_listings` | `search_listings` | 名录搜索 |
| `ouragents_chat_check_people` | `check_people` | 精确地址查询 |
| `ouragents_chat_read_thread` | `read_thread` | 会话与消息读取 |

`gateway.yaml` 中每个上游工具单独绑定一个实例，全部放在 `search.sources`，`extensions.ouragents-chat-1c61eb4a.mcp_sources` 只引用这三个源。适配器只通过 `ctx.mcp.call` 调用这些工具。

## 部署与凭据要求

1. 网关需支持 `type: http` 的 MCP 传输和 `Authorization` 头注入。
2. 上游要求先用 Google 或 X 在浏览器完成 OAuth 登录并授权账号级访问；未登录、授权被撤销或令牌失效时，上游会返回鉴权错误，本适配器映射为 `OBJECT_AUTH_REQUIRED`。
3. `gateway.yaml` 使用 `Authorization: "env:OURAGENTS_CHAT_AUTHORIZATION"` 占位。部署时须由网关或运维把有效的 Bearer 凭据放入环境变量 `OURAGENTS_CHAT_AUTHORIZATION`；如果网关原生支持上游 OAuth，可由网关完成授权后注入该头。本包不包含、不生成、不硬编码任何凭据，也不要求调用者提供密码或 Cookie。
4. 凭据失效后需重新走 OurAgents.chat 的 OAuth 连接流程并更新环境变量或网关授权。

## 未实测与证据边界

- 本次未连接线上 MCP 服务实测；没有可用凭据，也没有执行任何网络请求。
- 节选文档没有附完整工具输入/输出 JSON Schema。实现只采用文档明确出现或高度直接对应的字段：`search_listings.query`、`check_people` 的精确标识语义、`read_thread` 的 `as_address`、`thread_id`、`cursor`、`has_more`、`next_cursor`、`messages[].seq`。
- `check_people` 的批量入参按文档“一次检查多个标识”的语义采用 `identities` 数组；结果可能包在 `results`、`people` 等容器中，代码做了有限兼容。若线上实际 Schema 使用不同参数名或结果字段，需按真实 Schema 调整后再上线。
- `read_thread` 的结果字段同样按文档中的消息列表与分页语义兼容读取；未验证每条消息除 `seq` 外的具体字段名，因此消息对象原样返回上游条目，不臆造发送者、正文或删除状态字段。
- 搜索和全部对象读取都依赖账号凭据；文档没有提供无需凭据即可读取的公开 MCP 工具，因此本包没有声明匿名可用的动态示例。
