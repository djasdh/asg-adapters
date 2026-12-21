# Bird 邮件适配器（bird-9cff8ad9）

## 身份与能力范围

- 适配器 ID：`bird-9cff8ad9`，对应上游 Bird 托管 MCP 服务 `https://mcp.bird.com`。
- 平台 Bird 与适配器身份分开：`bird-9cff8ad9` 是本扩展包的私有 ID，不冒充 Bird 官方标识。
- 对外只提供对象读取能力，不照搬上游全部工具，不上传、发送、修改或删除任何数据。
- 当前声明两个业务对象：`email_thread`（邮件线程）与 `email_message`（线程内的邮件）。不声明搜索能力：节选没有给出可独立分页、可冷启动定位线程或消息的检索工具及其参数 Schema，因此不生成无法解析的候选引用。

## 业务输入

### 读取邮件线程

- 引用格式：`bird-9cff8ad9@email_thread=<thread_id>`
- 示例：`bird-9cff8ad9@email_thread=eth_example`
- 调用者只需提供线程 ID。示例中的 `eth_example` 是地址格式占位符，不代表账户中真实存在的线程；实际使用时替换为 Bird 邮箱返回的真实线程 ID。

### 读取邮件消息

- 引用格式：`bird-9cff8ad9@email_message=<thread_id>/<message_id>`
- 示例：`bird-9cff8ad9@email_message=eth_example/ems_example`
- 调用者一次提供线程 ID 和消息 ID，不需要先调用线程工具或获取内部 ID。示例中的 `eth_example`、`ems_example` 是格式占位符，实际使用时替换为真实 ID。

## 业务输出

`resolve` 成功时返回：

```js
{
  type: "email_thread" | "email_message",
  data: { /* 上游返回的对象数据 */ },
  links?: { /* 可解析的关联对象引用 */ }
}
```

- `email_thread`：`data` 为 `email_threads_get` 返回的线程对象。
- `email_message`：`data` 为 `email_threads_messages_get` 返回的邮件元数据，并合并 `email_threads_messages_body` 返回的正文，正文放在 `data.body`。若正文响应是纯文本，则包装为 `{ text: "..." }`。
- `email_message` 附带 `links.thread`，指向同线程的 `email_thread` 引用；该引用可直接冷启动读取，不依赖先前的搜索或调用。
- 不预取其他对象，不自动读取其他线程或消息。

### 错误

- `OBJECT_INVALID_REF`：地址格式不符合上述两种引用。
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、权限不足、令牌问题或 HTTP 401/403 等信息。
- `OBJECT_NOT_FOUND`：上游返回不存在或 HTTP 404。
- `OBJECT_UPSTREAM_ERROR`：其他上游错误。
- `OBJECT_INVALID_RESPONSE`：上游成功响应为空、不是 JSON 对象或不符合预期结构。

错误会抛出，不会用空对象或空壳数据冒充业务对象。

## 上游工具与必要转换

| 业务读取 | 上游 MCP 工具 | 传入参数 | 说明 |
| --- | --- | --- | --- |
| 读取邮件线程 | `email_threads_get` | `{ thread_id }` | 直接返回线程对象。 |
| 读取邮件消息元数据 | `email_threads_messages_get` | `{ thread_id, message_id }` | 直接读取指定线程中的指定消息。 |
| 读取邮件正文 | `email_threads_messages_body` | `{ thread_id, message_id }` | 属于同一封邮件的必要组成，合并到消息对象的 `data.body`。 |

转换仅包括：

1. 从适配器地址中解析 `thread_id` 和 `message_id`。
2. 为完成同一封邮件的读取，先调用消息元数据工具，再调用正文工具，并合并结果。
3. 将工具响应的 `structuredContent` 或文本 JSON 解析为对象；正文为纯文本时包装为 `{ text }`。
4. 为消息附加可解析的线程链接。

未复制上游代码，未添加第三方依赖。

## 凭据与部署

- 上游是远程 Streamable HTTP MCP：`https://mcp.bird.com`。
- Bird 托管 MCP 使用浏览器 OAuth 授权，不提供静态 API Key。`gateway.yaml` 中以 `Authorization: "env:BIRD_MCP_AUTHORIZATION"` 注入请求头，环境变量值应为已获授权的 Bearer 访问令牌，例如 `Bearer <access_token>`。不要把真实令牌写入仓库或 README。
- 如果部署环境中的网关支持交互式 OAuth，应由网关完成 Bird OAuth 授权并注入令牌；如果只能传递静态请求头，则需要在外部完成授权并刷新令牌后通过环境变量提供。令牌过期或被撤销时，调用会返回 `OBJECT_AUTH_REQUIRED`。
- 未授权或令牌无效时，Bird 托管 MCP 的工具调用会失败；因此虽然上游存在匿名公共端点，但节选未给出可冷启动读取业务对象且参数稳定的公开工具 Schema，本适配器没有把匿名文档搜索或审计能力包装成对象。

## 未实测说明

- 本次交付没有 Bird 账户、OAuth 授权令牌或真实邮件线程/消息 ID，因此所有上游调用均未实际联网验证。
- 上游工具入参 Schema 未在节选中直接给出；实现依据 Bird 文档中的 MCP 工具名及资源标识 `thread_id`、`message_id` 组织参数。部署前应使用真实授权账户核对三个工具的实际入参、错误文本和响应结构。
- 示例地址使用可解析的格式占位符，仅用于说明地址形态，不声称对应真实账户数据；上线前应替换为账户中的真实线程 ID 与消息 ID 进行验证。
- `gateway.yaml` 的远程 HTTP 绑定和 `Authorization` 传递方式也需要在目标网关中结合其 OAuth/令牌注入能力实际验证。
