# depesh-86d1217d

本扩展适配 depesh 智能收件箱的只读业务对象。插件身份是 `depesh-86d1217d`，上游平台是 `https://inbox.depesh.app/mcp`，两者分开标识。

所有上游调用都通过 `ctx.mcp.call` 完成，并且只绑定以下只读工具：`list_inbox`、`read_message`、`list_contacts`、`read_file`。`read_message` 在上游被标为只读工具，但其描述说明它会将被读取的消息标记为已读，这是本扩展唯一可能产生的上游状态变化。

## 业务能力与地址

### 1. `inbox` 集合

- 地址：`depesh-86d1217d@inbox=<open|unread|done|all>`
- 输入：状态 `open`、`unread`、`done` 或 `all`，由调用者明确选择，不默认取首项。
- 上游工具：`list_inbox`
- 上游参数：`{ status, limit: 100 }`
- 输出：`{ type: "inbox", data: { status, items: [{ ref, text }] } }`。`items` 是 `message` 类型的引用记录，`text` 是包含该 `msg_...` ID 的原始文本行，最多保留 500 个字符。
- 中间转换：在 `list_inbox` 的文本返回中按 `/msg_\w+/` 提取唯一消息 ID，并组装为 `depesh-86d1217d@message=<id>`。不调用 `read_message`，不读取正文。
- 分页限制：上游 `list_inbox` 没有游标参数，只有 `limit`，最大值为 100，因此本对象一次返回最多 100 条，不生成 `links.next`，也不伪造下一页地址。

### 2. `message` 对象

- 地址：`depesh-86d1217d@message=<msg_id>`
- 输入：上游格式的消息 ID，例如 `msg_...`。
- 上游工具：`read_message`
- 上游参数：`{ id: <msg_id>, include_thread: false }`
- 输出：`{ type: "message", data: { id, text } }`，`text` 为上游 `formatThread` 生成的完整文本结果。
- 中间转换：校验地址中的消息 ID 符合 `msg_\w+`，并校验返回文本确实包含该 ID；不返回其他线程消息。
- 已知 ref 可直接冷启动读取，不依赖之前的 `inbox` 列表或搜索。
- 副作用：上游会将消息标记为已读；不提供 `mark_done`、回复或发送能力。
- 关联附件：上游返回的是纯文本格式，没有稳定、结构化的附件路径字段，因此不猜测 `links.file`。附件路径以 `read_message` 文本中列出的路径为准，调用者可据此构造 `file` 地址。

### 3. `contact` 对象

- 地址：`depesh-86d1217d@contact=<url_encoded_email>`
- 输入：经过 URL 编码的联系人邮箱，例如 `alex%40example.com`。解码后必须符合基本邮箱格式。
- 上游工具：`list_contacts`
- 上游参数：`{}`
- 输出：`{ type: "contact", data: { email, text } }`。`text` 是 `list_contacts` 文本结果中第一个精确包含该邮箱的原始行。
- 中间转换：URL 解码邮箱，逐行提取邮箱地址并按小写精确比较，不取近似匹配项；找不到时抛出 `OBJECT_NOT_FOUND`。
- 冷启动：只需要邮箱地址，调用者不需要先取得上游内部 ID。
- 说明：`list_contacts` 同时返回联系人、待处理请求、已发送请求、分组和团队成员；本适配器只做“按邮箱精确定位原始行”。如果同一邮箱在多行出现，返回第一行。没有稳定结构化字段可用于区分联系人、请求或团队成员，因此不伪造额外角色字段。

### 4. `file` 对象

- 地址：`depesh-86d1217d@file=<msg_id>/<url_encoded_path>`
- 输入：消息 ID 和该消息附件的相对路径。路径必须进行 URL 编码，例如 `notes/plan.md` 编码为 `notes%2Fplan.md`。
- 上游工具：`read_file`
- 上游参数：`{ message_id: <msg_id>, path: <decoded_path> }`，不传 `offset` 和 `max_bytes`，使用上游默认值，避免猜测未提供的文件限制常量。
- 输出：`{ type: "file", data: { messageId, path, text, images? }, links: { message: {...} } }`。`text` 是上游返回的文本分片或格式说明；如果上游返回 `image` 内容块，则放入 `images`，包含 `mimeType` 和 base64 `data`。
- 中间转换：拆分消息 ID 与 URL 编码路径，解码并校验路径非空且不含 NUL；将上游 `content` 中的文本块与图片块分开提取。
- 已知 ref 可直接冷启动读取。默认只读取上游默认分片大小；由于未从证据中获得 chunk 文本中“下一 offset”的精确格式，本扩展不生成 `links.next`，也不伪造偏移量。需要后续分片时，应以原始 `read_file` 返回文本中给出的 offset 为准。

## 搜索能力

未声明 `provides: ["search"]` 和 `search_engines`。上游只有 `list_inbox`、`list_contacts` 等列举或按 ID 读取工具，没有查询参数、全文搜索或上游搜索接口。本扩展不把本地文本过滤包装成搜索能力。

## 未暴露的上游内容

- `send_message`、`prepare_upload`、`invite_contact`、`respond_to_request`、`mark_done` 会写入或改变状态，按只读要求未绑定。
- `whoami` 只返回当前账户的名称和邮箱，不是独立的邮件或联系人业务对象；未单独暴露。
- 上游注册信息列出的 `email` 在本适配器中体现为联系人和消息所携带的邮箱信息，没有独立的“读取邮件实体”工具，因此不创建空壳 `email` 对象。

## 错误处理

- 非法地址、未编码或解码失败、非法邮箱、缺失路径：抛出 `OBJECT_INVALID_REF`。
- 上游工具成功返回但无法从文本中验证所需 ID/内容：抛出 `OBJECT_PARSE_ERROR`。
- 上游消息包含 `not found`、`does not exist`、`not visible`、`invalid id`、`expired` 等：映射为 `OBJECT_NOT_FOUND`。
- 上游错误含 401、未授权、OAuth、Bearer、token、登录、disconnected 等：映射为 `OBJECT_AUTH_REQUIRED`。
- 其他上游工具错误：映射为 `OBJECT_UPSTREAM_ERROR`，消息保留上游去除 `depesh:` 前缀后的说明。
- 取消信号在调用上游前检查；网关层超时由 `timeout_ms` 控制。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与本 README 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 片段合并进网关配置。四个私有源都使用 Streamable HTTP 传输到 `https://inbox.depesh.app/mcp`，每个原生工具单独绑定，均设置 `adapter_only: true`。
3. `extensions` 键严格为 `depesh-86d1217d`，`mcp_sources` 列出四个私有源。
4. 设置环境变量 `DEPESH_MCP_AUTHORIZATION`，其值为完整的 HTTP `Authorization` 头，即 `Bearer <有效的 depesh OAuth 访问令牌>`。README 和配置中不包含任何实际凭据。

## 凭据要求

depesh 使用 OAuth 2.1（PKCE S256，也支持动态客户端注册）登录，连接地址是 `https://inbox.depesh.app/mcp`，所需范围是 `inbox`。上游没有匿名可读的公开数据，也没有可替代 OAuth 的静态 API Key。

`gateway.yaml` 只能通过环境变量注入静态请求头，不能自行完成 OAuth 登录或刷新令牌。因此部署方必须先通过 MCP OAuth 流程为对应账户取得访问令牌，并把带 `Bearer ` 前缀的值放入 `DEPESH_MCP_AUTHORIZATION`。访问令牌过期或被撤销后，上游会返回未授权错误，本扩展映射为 `OBJECT_AUTH_REQUIRED`；需要重新授权并更新环境变量。若网关进程已读取旧环境变量，还需重启或重新加载网关。未提供凭据时，所有对象读取都会失败，不会返回伪造数据。

## 未实测说明

本次交付没有可用的 depesh 账户或 OAuth 访问令牌，未对线上 `https://inbox.depesh.app/mcp` 执行真实调用，因此以下内容未经端到端实测：

- `list_inbox` 对“空收件箱”的实际文本；当前实现遇到不含 `msg_...` 的成功响应时返回空 `items`。
- `list_contacts` 的实际排版以及同一邮箱是否会在多行重复出现；当前实现按原始行精确定位。
- `read_file` 的默认分片大小、文本分片头格式以及图片块的实际返回情况。
- OAuth 访问令牌在部署环境中的刷新方式和有效期；当前仅支持通过环境变量提供现成令牌。

对象示例中的 `msg_7k2m9q4x8w1v3b6n` 来自上游工具文档中的消息 ID 格式示例，`notes/plan.md` 来自上游 `read_file` 的路径示例；这些示例用于展示地址格式，不代表该账户中真实存在对应消息或附件。`inbox=open` 是无需构造 ID 的合法示例地址。
