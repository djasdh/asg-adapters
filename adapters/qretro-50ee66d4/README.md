# qretro-50ee66d4

QRetro 单源只读适配器。适配器 ID `qretro-50ee66d4` 与平台身份分开：上游是托管在 `https://mcp.qretro.com` 的 QRetro MCP 服务，提供回顾板与计划扑克数据。

本适配器只暴露业务读取和搜索能力，不包含任何写入、删除、估分回写或投票操作。

## 业务对象

| 对象类型 | 业务含义 | 上游工具 | 地址格式 |
| --- | --- | --- | --- |
| `game` | QRetro 计划扑克牌局（planning poker game） | `poker.game.get` | `qretro-50ee66d4@game=<game_id>` |
| `product` | QRetro 回顾板（retrospective board） | `retro.board.summary.get` | `qretro-50ee66d4@product=<board_id>` |

说明：QRetro 文档中没有名为 `product` 的实体。本适配器把平台交付的核心业务产物“回顾板”映射为 `product` 类型，使调用者可以直接读取某一块回顾板。`game` 则对应平台原生的计划扑克牌局。

## 业务输入

### 读取牌局 `game`

输入：`game=<game_id>`，其中 `game_id` 是上游牌局 ID。

调用：`resolve` 调用私有源 `qretro_poker_game_get`，对应上游 `poker.game.get`，参数为 `{ "game_id": "<game_id>" }`。

输出：`{ type: "game", data: ... }`。`data` 保留上游返回的牌局字段，并确保包含 `id`。`data` 可能包含估分刻度、进度、当前任务和加入链接等上游字段，具体以真实响应为准。

### 读取回顾板 `product`

输入：`product=<board_id>`，其中 `board_id` 是上游回顾板 ID。

调用：`resolve` 调用私有源 `qretro_retro_board_summary_get`，对应上游 `retro.board.summary.get`，参数为 `{ "board_id": "<board_id>" }`。

输出：`{ type: "product", data: ... }`。`data` 保留上游返回的回顾板摘要字段，并确保包含 `id`。该工具按文档提供回顾板摘要、模板名称、完成状态和参与者信息，不额外预取卡片、行动项、洞察、健康度或 ROTI。

### 搜索回顾板

搜索运行时身份：`engine.id = "gateway.search:qretro"`、`engine.group = "gateway.search"`、`engine.name = "qretro"`，与 manifest 中的 `gateway.search:qretro` 一致。

输入：关键词 `query`，例如 `flaky tests`。`options.recallLimit` 用于限制返回候选数，未提供或无效时默认 10；`options.signal` 传递给上游调用。

调用：`retro.boards.search`，参数为 `{ "query": "<关键词>" }`，绑定在私有源 `qretro_retro_boards_search` 上。

输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每个候选的 `ref` 都是可直接传给 `resolve` 的 `qretro-50ee66d4@product=<board_id>`，`text` 是由标题、名称、摘要、团队、日期等可用字段压成单行的展示文本。缺少合法 ID 的行会被跳过，不生成不可解析的引用。搜索只返回候选，不自动读取任何候选的完整对象。

上游或参数失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与中间转换

| 私有源 | 上游工具 | 用途 | 中间转换 |
| --- | --- | --- | --- |
| `qretro_poker_game_get` | `poker.game.get` | 按 ID 读取牌局 | 从 `structuredContent` 或文本 JSON 解析响应；兼容 `game`、`item`、`result`、`data` 包裹字段；补全 `id`。 |
| `qretro_retro_board_summary_get` | `retro.board.summary.get` | 按 ID 读取回顾板摘要 | 从 `structuredContent` 或文本 JSON 解析响应；兼容 `board`、`summary`、`item`、`result`、`data` 包裹字段；补全 `id`。 |
| `qretro_retro_boards_search` | `retro.boards.search` | 关键词搜索回顾板 | 兼容数组响应和 `boards`、`items`、`results`、`data`、`hits` 包裹字段；提取 `board_id`、`boardId`、`id` 或 `uuid` 作为回顾板 ID；生成 `product` 引用。 |

适配器只通过 `ctx.mcp.call` 只读访问上述私有源，不直接访问 HTTP，不访问文件，不调用其他上游工具。

错误处理：

- 地址格式错误：抛出 `OBJECT_INVALID_REF`。
- 上游明确返回认证、授权或作用域错误：对象读取抛出 `OBJECT_AUTH_REQUIRED`。
- 其他上游错误或非法响应：抛出 `UPSTREAM_ERROR`、`UPSTREAM_EMPTY`、`UPSTREAM_BAD_JSON` 或 `OBJECT_NOT_FOUND`。
- 搜索错误统一包装为 `{ ok: false, error: { kind: "api", message } }`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 按平台目录结构部署。
2. `gateway.yaml` 为三个上游工具分别绑定一个 `adapter_only` 的 `mcp` 源，并全部列入扩展 `qretro-50ee66d4` 的 `mcp_sources`。
3. 三个源都使用远端 Streamable HTTP：`https://mcp.qretro.com`，超时 30 秒。
4. 确认网关运行时支持远端 MCP 的 OAuth 2.1 授权流程，并能把访问令牌附加到对 `https://mcp.qretro.com` 的请求上。

## 凭据与权限要求

QRetro 使用 OAuth 2.1，不需要也不应在仓库中放置客户端密钥、访问令牌或账号密码。首次访问时由支持 OAuth 的 MCP 客户端引导用户登录 QRetro 并授权；访问范围受用户所属团队限制。

最少需要 `mcp:read` 作用域。未登录、令牌过期、授权被撤销、作用域不足或用户不属于目标团队时，上游会拒绝读取；对象读取会抛出 `OBJECT_AUTH_REQUIRED` 或上游错误，搜索会返回 `ok: false`。本包不包含任何实际凭据，也未配置静态 `Authorization` 头。

如果部署网关只支持静态请求头而不支持 OAuth 2.1，需要由平台以安全的环境变量注入有效访问令牌；本包没有假定某个未经验证的请求头配置，部署时需按网关实际能力补充。

## 示例与限制

- manifest 中的 `game=1`、`product=1` 仅表示可解析的地址格式。真实 ID 由 QRetro 上游生成，需从已授权账号的回顾板或牌局页面、其他工具结果中取得；由于需要登录，本包没有伪造或声称存在具体 ID。
- 搜索只覆盖 `retro.boards.search` 能搜索的回顾板内容，不搜索计划扑克牌局。
- 不提供团队列表、行动项列表、卡片列表、牌局任务列表、洞察、健康度或 ROTI 的独立读取；调用者如需这些数据，应通过平台后续扩展或上游其他工具明确增加对象类型。
- 不实现写入、删除、导入、揭示票数、回写估分等需要 `mcp:write` 或 `mcp:delete` 的能力。

## 未实测情况

本包依据 QRetro 公开仓库中的 README、`server.json` 和工具说明编写，编写时没有 QRetro 账号、OAuth 会话或可复现的访问令牌，因此以下内容未经真实调用验证：

- 三个工具的实际输入参数名是否严格为 `game_id`、`board_id`、`query`。
- `retro.boards.search` 是否允许不传团队过滤条件并进行跨团队搜索。
- 真实响应的包裹字段、分页字段、ID 类型和错误文本格式。
- 网关对 `https://mcp.qretro.com` 的 OAuth 2.1 发现与令牌刷新行为。

代码已对常见响应包裹形式和数组形式做兼容解析，但上线前应使用真实 QRetro 账号验证三个上游调用，并根据实际响应调整字段提取逻辑。
