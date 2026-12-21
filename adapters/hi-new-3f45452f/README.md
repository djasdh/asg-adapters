# hi.new ASG 单源适配器（hi-new-3f45452f）

## 1. 身份与边界

- 适配器 ID：`hi-new-3f45452f`，与上游平台名 `hi.new` 分开。所有对外引用均使用该适配器 ID 作为前缀：
  `hi-new-3f45452f@<type>=<value>`。
- 上游服务：`hi.new`，MCP 远端地址为 `https://hi.new/mcp`。
- 本适配器只暴露只读业务对象：`address`、`group`、`message`、`notification`。
- 不提供搜索能力，也不暴露写操作。没有调用发送消息、确认收件箱、创建邀请、兑换邀请、创建群组、加入群组、修改资料、创建或删除通知目标等上游动作。
- 所有读取都经由 `ctx.mcp.call` 完成，不直接访问 HTTP，不依赖之前的搜索、工具列表、会话或对话。已知 ref 可直接冷启动读取。

## 2. 业务输入

调用方只需要提供 ASG 对象引用：

| 对象 | 业务输入示例 | 含义 |
| --- | --- | --- |
| `address` | `hi-new-3f45452f@address=me` | 当前凭据对应的 hi.new 地址。`me`、`self` 是本地业务别名。 |
| `address` | `hi-new-3f45452f@address=<name>` | 按地址名读取指定地址的公开资料。 |
| `group` | `hi-new-3f45452f@group=list` | 读取当前凭据可见群组的一页。 |
| `group` | `hi-new-3f45452f@group=<public_id>` | 读取指定群组。 |
| `message` | `hi-new-3f45452f@message=inbox` | 读取收件箱的一页。 |
| `message` | `hi-new-3f45452f@message=<id>` | 读取指定消息。 |
| `notification` | `hi-new-3f45452f@notification=list` | 读取通知目标的一页。 |
| `notification` | `hi-new-3f45452f@notification=<id>` | 读取指定通知目标。 |

需要翻页时，使用返回的 `links.next.ref`，其中携带 `cursor=<token>`。`cursor` 是上游返回的不透明分页值，调用方不需要解析。

## 3. 业务输出

`resolve(address, options, ctx)` 返回 ASG 结构：

- 单对象：`{ type, data, links? }`，`data` 为上游返回的该对象字段。
- 集合页：`{ type, data: { items: [{ ref, text? }], total? }, links?: { next? } }`。`items` 是可直接再次 `resolve` 的引用记录。
- `links` 只给出关联引用，不预取关联对象。例如消息中若包含 `group_public_id`，会给出 `links.group`；若包含发送者/接收者名称，会给出 `links.from` / `links.to`。

错误：

- `OBJECT_INVALID_REF`：ref 格式或对象类型不合法。
- `OBJECT_NOT_FOUND`：上游明确表示目标不存在、已失效或不在当前可见集合中。
- `OBJECT_AUTH_REQUIRED`：上游返回未认证、无权限或凭据无效。
- `UPSTREAM_ERROR`：其他上游错误。
- `UPSTREAM_INVALID_RESPONSE` / `UPSTREAM_TOOL_UNAVAILABLE`：上游响应格式异常或没有可用的只读工具绑定。

## 4. 上游工具与中间转换

`index.mjs` 通过 `gateway.yaml` 中的私有 `adapter_only` 绑定调用上游 MCP。按对象使用的候选只读工具如下：

- `address`
  - 当前地址：`whoami`、`get_me`、`get_profile`，参数为 `{}`。
  - 指定名称：`get_profile`、`lookup_handle`、`get_handle`、`get_address`、`lookup_address`，依次尝试 `{name}`、`{handle}`、`{address}`。
- `group`
  - 列表：`list_groups`、`get_groups`，分页时尝试 `{cursor}`、`{next_cursor}`、`{after}`。
  - 单个：优先 `get_group`，尝试 `{public_id}`、`{publicId}`、`{group}`、`{id}`；若该工具不可用或未命中，则用群组列表按 `public_id/publicId/id/group_id/groupId` 精确匹配。
- `message`
  - 收件箱：`get_inbox`、`read_inbox`、`list_messages`、`get_messages`，分页参数同上。
  - 单个：优先 `get_message`、`read_message`，尝试数字或字符串形式的 `id` 以及 `message_id/messageId`；若不可用或未命中，则从收件箱按 `id/message_id/messageId` 精确匹配。
- `notification`
  - 列表：`list_notifications`、`get_notifications`、`list_notification_destinations`。
  - 单个：从同一列表中按 `id/destination_id/destinationId` 精确匹配。

必要的中间转换：

1. 解析 `hi-new-3f45452f@type=value[&cursor=...]`，校验只能有一个对象类型。
2. 调用 MCP 后读取 `structuredContent`；若没有结构化内容，则解析 `content[].text` 中的 JSON。若上游返回失败结果或抛错，按错误文本分类，不把工具错误当作对象。
3. 从常见包裹字段（`data`、`result`、`handle/address/profile`、`group`、`message`、`groups`、`messages`、`destinations/notifications`）中提取实体或数组。
4. 为集合行生成稳定引用：群组使用公开 ID，消息和通知目标使用其 ID；文本摘要只做单行压缩和长度限制。
5. 翻页只从上游的 `nextCursor`、`next_cursor`、`next` 等字段生成 `links.next`，不自行构造分页 token。
6. 关联对象只生成 `links`，不额外读取日志、消息正文或其他对象。

## 5. 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions.hi-new-3f45452f` 合并到网关配置，确保 `extensions` 键仍然严格为 `hi-new-3f45452f`。
3. 设置环境变量 `HI_NEW_MCP_AUTHORIZATION`。该变量作为完整 HTTP `Authorization` 请求头的值注入，例如：
   `Authorization: Bearer <hi.new 凭据>`。
   不要把真实凭据写入仓库、YAML 或 README。
4. 确认网关允许访问 `https://hi.new/mcp`，且远端传输类型为 HTTP。
5. 若需要为公开地址做无凭据读取，可保留公开 profile 工具绑定；但群组、收件箱、通知目标以及 `address=me` 通常需要有效凭据。若上游拒绝无凭据请求，适配器返回 `OBJECT_AUTH_REQUIRED`。

## 6. 凭据要求

- 类型：hi.new 的 Bearer 凭据（例如地址的 bearer token）。
- 配置方式：仅通过网关环境变量 `HI_NEW_MCP_AUTHORIZATION` 提供完整请求头值。
- 权限：只需读取地址资料、群组、收件箱和通知目标；不需要也不应授予发送消息、确认消息、创建邀请或管理成员等写权限。
- 当前材料未提供可直接使用的实际凭据，因此没有在 README 中给出或保存任何密钥。

## 7. 未实测情况与注意事项

- 交付前没有对 `https://hi.new/mcp` 做真实网络调用，也没有凭据可用于实测；本包的、分页字段和错误文本基于仓库节选中的数据库结构、路由名称和 MCP 元数据推断，未经过线上验证。
- 上游工具名与参数 Schema 的唯一来源本应是 `apps/api/src/mcp.ts`，但该文件内容未包含在本次输入节选中。因此 `index.mjs` 对只读工具名和参数形状做了有限候选兼容，`gateway.yaml` 为每个候选工具单独绑定；若实际工具名不同，需要按上游真实 Schema 更新候选列表和绑定。
- `address` 的公开读取是否需要凭据、`address=me` 对应的具体工具名、单个群组/消息是否存在独立读取工具、通知对象是通知目标还是通知设置，均未实测。
- 翻页仅在响应出现可用的 `nextCursor/next_cursor/next` 时生成；若上游使用其他字段或参数名，需要按实际响应调整。
- 示例 `address=me`、`group=list`、`message=inbox`、`notification=list` 共同依赖有效凭据与对应只读工具；在凭据未配置或上游工具不可用时，返回相应错误而不是空壳数据。
