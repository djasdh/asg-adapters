# Keeploop 邮件适配器（keeploop-d57af533）

本适配器只读访问 Keeploop 托管 MCP 连接器 `https://mcp.keeploop.app/mcp`，对外提供一项业务对象 `email` 和一项搜索能力。适配器身份 `keeploop-d57af533` 与平台 `Keeploop` 分开命名。

## 业务输入

1. 对象读取
   - 地址格式：`keeploop-d57af533@email=<mail_id>`
   - 示例：`keeploop-d57af533@email=12345`
   - 输入仅为 `mail_id`，无需先调用搜索或获取内部 ID。`mail_id` 可以是数字或上游返回的字符串标识，不能包含空白或 `@`。
   - 已知 `mail_id` 时可冷启动读取，不依赖之前的搜索、工具列表、会话或对话。

2. 搜索
   - 搜索能力 ID：`gateway.search:keeploop-d57af533`
   - 输入：查询字符串 `query`，作为邮件主题关键词使用；`options.recallLimit` 控制返回候选数量，默认 20；`options.signal` 用于取消。
   - 空查询返回失败，不访问上游。

## 业务输出

1. `resolve`
   - 成功返回 `{ type: 'email', data }`，`data` 为上游 `get_email` 返回的邮件对象，保留上游字段。
   - 地址格式错误抛出 `OBJECT_INVALID_REF`。
   - 上游报错、未找到或需要授权时抛出带 `code` 的错误，可能为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`；无法解析返回内容时抛出 `OBJECT_NOT_FOUND`。
   - 不预取关联对象，不返回未声明的链接。

2. `engine.runtime.search`
   - 成功返回 `{ ok: true, latencyMs, results }`。
   - `results` 每项为 `{ ref, text }`，`ref` 形如 `keeploop-d57af533@email=<mail_id>`，`text` 为单行文本，包含发件人、主题、摘要、日期及 `mail_id`，可直接用于后续 `resolve`。
   - 缺少 `mail_id` 的候选会被跳过，不生成不可解析的引用。
   - 失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

## 上游工具及中间转换

1. 对象读取
   - 上游工具：`get_email`
   - 参数：`{ mail_id }`，`mail_id` 取自地址中 `email=` 后的部分。
   - 转换：解析 MCP 结果，优先取 `structuredContent`，否则把 `content[].text` 按 JSON 解析；若为纯文本则视为格式异常。仅做结果解析与错误分类，不改写邮件内容。

2. 搜索
   - 上游工具：`search_mail`
   - 参数：`{ subject: query }`。依据上游文档，`search_mail` 明确支持的过滤参数包括 `subject`、`participant`、`sender`、`unread_only`、`since`、`has_attachments`、`account`、`category`；文档未给出自由文本参数名，因此这里使用有文档依据的 `subject`，不猜测未记载的 `query` 参数。
   - 转换：从返回对象中识别结果数组（兼容顶层数组及 `results`、`mails`、`emails`、`items`、`messages` 等字段，或首个数组字段），读取每项的 `mail_id`，拼接单行摘要并生成 `email` 引用。
   - 限制：这是按主题关键词的检索，不是全文检索；上游对 `subject` 是精确还是包含匹配未在材料中说明。

## 覆盖范围说明

- 材料仅给出 Keeploop 的工具名和部分参数说明，没有给出 `contact`、`note` 的读取工具名与参数，也没有给出按 `message` 标识冷启动读取单条消息的工具，因此未声明 `contact`、`note`、`message` 对象，避免猜测接口或伪造引用。
- `search_messages` 只记载了 `sender`、`chat`、`since` 过滤参数，`read_message_attachment` 读取的是消息附件而非消息对象，故未将其包装成 `message` 对象。
- 写操作（草稿、发送、附件保存、权限提案等）均未暴露，适配器只做只读访问。
- 未暴露 `get_thread`、`list_events`、`find_free_time`、`awaiting_reply` 等工具，因为它们不属于本次要求的业务对象，或缺少稳定的引用格式；跨对象组合与分析交给 Agent 完成。

## 部署

1. 将四个文件按 ASG 扩展包结构部署，`manifest.id` 与 `gateway.yaml` 中 `extensions` 的键均为 `keeploop-d57af533`。
2. `gateway.yaml` 在 `search.sources` 中为 `search_mail` 和 `get_email` 各绑定一个私有实例，二者都标记 `adapter_only: true`，并列入 `extensions.keeploop-d57af533.mcp_sources`。
3. 上游为远端 Streamable HTTP 服务 `https://mcp.keeploop.app/mcp`，无需本地启动命令。
4. 本适配器不新增任何 npm 依赖，运行环境需支持 ESM。

## 凭据要求

- Keeploop 托管连接器要求先通过 Keeploop 完成登录，并在 Keeploop 的 Mac 端批准该连接；远端使用还需要 Keeploop Pro 或其免费试用。
- 用户需要在 Apple Silicon Mac（macOS 26 或更高）上安装并运行 Keeploop，且已开启要访问的邮件来源。否则上游会返回未授权、未安装或来源关闭等错误。
- `gateway.yaml` 使用请求头 `Authorization: env:KEEPLOOP_AUTHORIZATION`。部署时在环境中设置 `KEEPLOOP_AUTHORIZATION`，值为已获得的授权头内容（例如 `Bearer <access_token>`）。仓库和本文档不包含任何实际凭据。
- 上游通常采用交互式 OAuth 授权；本配置假设网关侧已有可用的访问令牌并通过环境变量注入。若部署环境需要由网关完成 OAuth 流程，应按网关文档调整传输与授权配置。

## 未实测情况

- 未使用真实 Keeploop 账号、Mac 端 Keeploop 应用或授权令牌进行实测；所有请求路径、返回结构和错误分类均依据仓库文档与技能说明编写。
- `search_mail` 的实际返回字段名、`get_email` 的实际返回结构、`mail_id` 的实际格式、`subject` 的匹配语义均未通过真实 Schema 验证，代码对常见包装形态做了兼容，但仍可能因上游结构不同而需要调整。
- 托管连接器的 OAuth 与请求头注入方式未实测。
- 示例地址 `keeploop-d57af533@email=12345` 仅展示可解析格式，不代表任何真实邮箱中存在该邮件。
