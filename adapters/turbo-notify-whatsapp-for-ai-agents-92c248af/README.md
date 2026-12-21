# Turbo Notify WhatsApp 适配器（turbo-notify-whatsapp-for-ai-agents-92c248af）

本扩展包只通过 `ctx.mcp.call` 只读调用上游 Turbo Notify MCP 服务 `https://mcp.turbonotify.com`，对外提供消息搜索、消息读取、联系人读取和号码读取。适配器身份为 `turbo-notify-whatsapp-for-ai-agents-92c248af`，搜索运行时身份为 `gateway.search:turbo-notify`。

## 业务输入与输出

### 1. 搜索

- 输入：`query`；可选 `options.recallLimit`（默认 10，最大 50）；`options.signal` 由调用方环境提供。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- `ref` 形如 `turbo-notify-whatsapp-for-ai-agents-92c248af@message=<id>`，可直接交给对象读取。
- `text` 为单行摘要，包含聊天或发送者标签、消息文本和时间（上游返回时）。

### 2. 读取号码

- 地址：`turbo-notify-whatsapp-for-ai-agents-92c248af@number=<id>` 或 `@number=main`。
- 输出：`{ type: 'number', data }`，`data` 为上游 `list_numbers` 返回的对应号码记录。
- `main` 表示默认号码；如果上游标记了 `is_main` 或 `main`，则匹配该记录；如果列表只有一个号码，也可通过 `main` 读取该唯一号码。

### 3. 读取消息

- 地址：`turbo-notify-whatsapp-for-ai-agents-92c248af@message=<id>`。
- 输出：`{ type: 'message', data, links? }`。
- 如果消息记录包含 `contact_id`，额外返回 `links.contact`，指向可读取的联系人引用，不预取联系人内容。

### 4. 读取联系人

- 地址：`turbo-notify-whatsapp-for-ai-agents-92c248af@contact=<contact_id 或 id>`。
- 输出：`{ type: 'contact', data }`，`data` 为上游 `list_contacts` 返回的对应联系人记录。

## 上游工具及中间转换

本适配器绑定并调用以下只读上游工具：

- `list_numbers`：读取号码对象。无参数。适配器按 `id`、`number_id`、`number`、`phone`、`name`、`label` 与地址标识匹配，并支持 `main` 默认号码语义。若未找到且 `main` 对应唯一号码，则使用该号码。
- `list_messages`：用于搜索候选和冷启动读取消息对象。搜索时调用 `{ limit: 50 }`，对上游返回的消息按查询词本地过滤；若没有关键词命中，则回退为最近消息候选。读取指定消息时按 `limit: 50` 和上游返回的分页游标（`next_cursor`、`nextCursor`、`next`）最多翻 8 页，在本地按消息标识查找目标，不依赖之前的搜索、工具列表或会话。
- `list_contacts`：用于读取指定联系人。先调用无参数列表，若上游返回游标则继续翻页，最多 8 页，在本地按 `contact_id` 或 `id` 精确匹配。

中间转换均位于 `index.mjs`：地址解析与 URL 解码、上游结果解包（支持 `structuredContent` 或 `content[].text` 中的 JSON）、列表字段兼容（`numbers`、`messages`、`contacts` 以及 `data` 包装）、消息单行摘要拼接、关键词过滤与候选截断。

错误码：地址格式错误为 `OBJECT_INVALID_REF`，上游鉴权问题为 `OBJECT_AUTH_REQUIRED`，未找到目标为 `OBJECT_NOT_FOUND`，其他上游读取或解析失败为 `OBJECT_READ_FAILED`。

## 未实现的对象

注册表列出了 `answer`、`group`、`reminder`，但本次提供的上游证据只出现了 `list_numbers`、`list_messages`、`get_message`、`get_usage`、`list_contacts` 等名称，没有提供这些对象的独立读取工具、参数 Schema 或返回 Schema。为避免猜测上游接口、伪造 ID 或制造空壳数据，本适配器没有实现 `answer`、`group`、`reminder` 对象。消息、联系人和号码均来自已查证的只读工具名称；`get_message` 也未绑定，因为节选未给出其参数 Schema，消息读取改用参数已明确的 `list_messages` 分页定位。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展包源目录。
2. 按 `gateway.yaml` 在网关中注册三个私有 MCP 源 `turbo_notify_list_numbers`、`turbo_notify_list_messages`、`turbo_notify_list_contacts`，全部使用远程 HTTP 传输指向 `https://mcp.turbonotify.com`。
3. 在 `extensions` 中使用 manifest 的 `adapterId` 原样作为键：`turbo-notify-whatsapp-for-ai-agents-92c248af`，其 `mcp_sources` 已列出上述三个源。
4. 配置网关运行环境的变量 `TURBO_NOTIFY_AUTHORIZATION`。该变量值应是完整的授权头值，例如 `Bearer <Turbo Notify API Key>` 或有效的 OAuth 访问令牌。不要把实际密钥写入 `gateway.yaml`、README 或任何源文件。
5. 需要 Turbo Notify 账号，并在控制台将 WhatsApp 号码连接到该账号；没有已连接号码时，号码读取可能无结果，消息和联系人读取也可能为空或失败。

## 凭据要求与未实测说明

- 所有读取都需要 Turbo Notify 账号授权（API Key 或 OAuth 访问令牌），上游没有无凭据即可读取的公开动态数据。本说明不包含实际凭据。
- 本适配器未在真实 Turbo Notify 账号上实测：本次任务未提供可用凭据，也未提供上游工具的完整参数与返回 Schema。
- 已验证的实现范围仅依据节选文档：`list_numbers`、`list_messages`（含 `limit`、`cursor`、`contact_id` 的文档描述）和 `list_contacts` 的工具名称；`messages`、`numbers`、`contacts`、`contact_id`、`id`、`message_id`、`next_cursor` 等响应字段名为兼容性解析假设，若真实响应结构不同，需要按实际上游结果调整。
- `message` 读取返回的是 `list_messages` 返回的记录，可能只有截断预览，并非完整的单条消息详情；这是因为 `get_message` 的参数 Schema 未在证据中出现，未做猜测调用。
