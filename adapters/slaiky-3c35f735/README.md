# slaiky-3c35f735

Slaiky 平台（`https://app.slaiky.xyz`）的 ASG 单源只读适配器。平台身份是 Slaiky，适配器身份是 `slaiky-3c35f735`；搜索运行时身份是 `gateway.search:slaiky-3c35f735`，其中 `group` 为 `gateway.search`、`name` 为 `slaiky-3c35f735`，三者一致。

适配器只暴露业务原子能力：一次搜索返回消息候选，一次对象读取返回一个频道、消息、回复、投票或提醒。所有上游访问都通过 `ctx.mcp.call`，不写入、不预取关联对象、不依赖之前的搜索或会话状态。

## 业务输入与输出

### 1. 搜索：Slaiky 消息

- 入口：`engine.runtime.search(query, options, ctx)`。
- 业务输入：`query` 为关键词或 Slaiky 查询语法，例如 `launch`、`in:#general from:@alice has:link`；`options.recallLimit` 限制返回候选数，默认 20；`options.signal` 由网关传入，本实现未额外转发给上游。
- 上游工具：`search_messages`，调用参数为 `{ query }`。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每个候选的 `ref` 是 `slaiky-3c35f735@post=<消息ID>`，`text` 是压成单行的频道、作者和消息摘要。没有可用消息 ID 的条目会被丢弃，因为无法生成可解析引用。
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。

### 2. chat：频道

- 业务输入：`slaiky-3c35f735@chat=<频道名或频道ID>`，例如 `chat=general` 或 `chat=<频道ID>`。
- 上游工具：`list_channels`，无参数。
- 中间转换：从响应的 `channels`、`items` 或 `results` 数组（或直接数组）中，用 `id`、`_id`、`name`、`slug`、`title` 与地址值做忽略大小写、忽略开头 `#` 的精确匹配。
- 输出：`{ type: 'chat', data: <频道对象> }`。
- 找不到抛 `OBJECT_NOT_FOUND`；匹配到多个同名频道抛 `OBJECT_AMBIGUOUS`，此时应改用频道 ID。

### 3. post：消息或主题根消息

- 业务输入：`slaiky-3c35f735@post=<消息ID>`。
- 上游工具：`read_thread`，调用参数为 `{ message_id: <消息ID> }`。
- 中间转换：从返回的根消息字段 `message`、`post`、`parent` 及 `replies`、`comments`、`messages` 数组中，查找 ID 严格等于地址中消息 ID 的条目。
- 输出：`{ type: 'post', data: <消息对象>, links: { chat?: { ref, text } } }`。仅当消息或主题响应里能确认频道名或频道 ID 时，才在 `links.chat` 给出频道引用，不额外请求频道。
- 找不到抛 `OBJECT_NOT_FOUND`。

### 4. comment：主题回复

- 业务输入：`slaiky-3c35f735@comment=<主题消息ID>:<回复ID>`。
- 上游工具：`read_thread`，调用参数为 `{ message_id: <主题消息ID> }`。
- 中间转换：在返回的 `replies`、`comments`、`messages` 数组中按回复 ID 精确查找。
- 输出：`{ type: 'comment', data: <回复对象>, links: { post: { ref, text }, chat?: { ref, text } } }`。`links.post` 指向主题根消息，`links.chat` 仅在能确认频道时给出，均不预取。
- 找不到抛 `OBJECT_NOT_FOUND`。

### 5. poll：投票或签到轮次

- 业务输入：`slaiky-3c35f735@poll=<投票ID>`。
- 上游工具：`get_poll`，调用参数为 `{ poll_id: <投票ID> }`。
- 中间转换：若响应形如 `{ poll: {...} }`，取内层 `poll`；否则使用响应对象本身。
- 输出：`{ type: 'poll', data: <投票对象> }`。
- 上游未找到、返回非对象或授权失败时抛错。

### 6. reminder：提醒

- 业务输入：`slaiky-3c35f735@reminder=<提醒ID>`。
- 上游工具：`list_reminders`，无参数。
- 中间转换：从响应的 `reminders`、`items` 或 `results` 数组（或直接数组）中，按 `id`、`_id` 或 `key` 精确查找地址中的提醒 ID。该读取是列表扫描，不依赖之前搜索。
- 输出：`{ type: 'reminder', data: <提醒对象> }`。
- 找不到抛 `OBJECT_NOT_FOUND`。

## 错误约定

- `OBJECT_INVALID_REF`：地址缺少类型、ID 为空、百分号编码无效或 `comment` 地址缺少主题与回复两段。
- `OBJECT_NOT_FOUND`：上游明确未找到或精确匹配没有结果。
- `OBJECT_AMBIGUOUS`：频道名或频道 ID 命中多个对象。
- `OBJECT_AUTH_REQUIRED`：上游提示未登录、OAuth、401/403、权限不足等。
- `UPSTREAM_ERROR`：其他上游错误、空响应或读取失败。
- 搜索不向外抛异常，统一返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

## 上游工具与参数汇总

| 业务能力 | 上游原生工具 | 本适配器传给上游的参数 |
| --- | --- | --- |
| 搜索 post 候选 | `search_messages` | `{ query }` |
| 读取 chat | `list_channels` | `{}` |
| 读取 post | `read_thread` | `{ message_id }` |
| 读取 comment | `read_thread` | `{ message_id: <主题ID> }` |
| 读取 poll | `get_poll` | `{ poll_id }` |
| 读取 reminder | `list_reminders` | `{}` |

`gateway.yaml` 为每个原生工具单独绑定一个 `adapter_only` 的远程 HTTP 实例，全部登记在扩展 `slaiky-3c35f735` 的 `mcp_sources` 下。上游是 Streamable HTTP 端点 `https://app.slaiky.xyz/api/mcp`，无 npm 包启动命令。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本文件放入同一个扩展目录，由支持 ASG 0.6.2 的网关加载。
2. 将 `gateway.yaml` 的 `search.sources` 合并到网关配置；`extensions.slaiky-3c35f735.mcp_sources` 必须保留，且其中每个名称都要存在于 `search.sources`。
3. 网关需支持从该远程 MCP 端点发现并完成 OAuth 2.1 + PKCE。若网关不完成 OAuth，工具调用会以 `OBJECT_AUTH_REQUIRED` 失败。
4. 不提供静态 API Key 或请求头占位符；这是上游文档描述的无密钥 OAuth 连接方式。

## 凭据与权限要求

- Slaiky 使用 OAuth 2.1 与 PKCE。首次连接时用户在浏览器登录 Slaiky，选择允许的 workspace 和权限，再确认授权。
- 没有实际凭据写入本扩展包，也不需要部署者复制 token 到文件或环境变量。
- 只能看到所选 workspace 内该用户可见的频道、会话、投票和提醒。如果连接时未允许相应能力，上游可能不提供工具或返回权限错误，适配器将其归为授权或上游错误。
- 若部署环境改用 Slaiky 文档提到的机器人 token，属于网关侧的额外认证配置，本扩展包未包含，也未验证。

## 未实测情况与限制

- 提供的是仓库节选，没有可用的 Slaiky 登录会话；因此所有工具调用、OAuth 流程和真实响应结构均未实测。
- 节选只给出了工具职责和调用场景，没有给出完整入参 Schema、ID 类型和响应包裹格式。本实现按文档中可直接对应到工具职责的最小参数名调用（`query`、`message_id`、`poll_id`），并对常见包裹形式做归一化；若真实 Schema 使用其他参数名或嵌套层级，需要按真实 Schema 调整。
- manifest 中的示例地址（如 `chat=general`、`post=123`、`comment=123:456`、`poll=123`、`reminder=123`）只展示可直接使用的地址格式，不是从实际 workspace 抓取的 ID，不能保证在任意账号下解析成功。部署后应使用搜索返回的 `post` 引用或真实频道名、投票 ID、提醒 ID。
- `post` 和 `comment` 的冷启动读取依赖 `read_thread` 能按消息 ID 返回根消息及回复；如果实际服务只能对已有回复的主题使用 `read_thread`，普通无回复消息的 `post` 读取可能失败。
- `reminder` 没有单条读取工具，只能通过 `list_reminders` 列表扫描定位；列表分页或权限范围由上游决定。
- 未实现写操作、文件搜索、画布、列表、工作流、签到、定时消息、人员搜索和频道消息翻页。这些不是本次声明的业务对象；如需扩展，应先用真实工具 Schema 补充证据。
- 网关是否自动把 `options.signal` 传给上游由网关实现决定；本适配器只读访问，不修改任何 Slaiky 数据。
