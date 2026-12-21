# assetra-graded-trading-card-prices-p-85084759

Assetra 评级卡公开价格与个人收藏组合的 ASG 只读适配器。对象类型为 `price` 与 `portfolio`，搜索能力只使用 Assetra 公开的 `search_cards` 工具。所有上游访问都经 `ctx.mcp.call` 完成，不写入、不修改、不删除。

## 上游端点与凭据

| 上游 | 地址 | 凭据 | 用途 |
| --- | --- | --- | --- |
| Assetra 公开市场数据 | `https://assetra.co/mcp` | 无，免费只读 | `search_cards`、`get_card` |
| Assetra 个人账户 | `https://assetra.co/mcp/account` | OAuth 2.1（PKCE）访问令牌 | `get_my_collection` |

个人账户端点所需的 OAuth 访问令牌不是在本适配器内完成授权流程获得的。部署时由网关或外部 OAuth 客户端先完成 Assetra 账户授权，再把请求头值放入环境变量 `ASSETRA_ACCOUNT_AUTHORIZATION`，格式为 `Bearer <access_token>`。仓库和配置中不包含实际令牌。未提供该环境变量或令牌失效时，`portfolio=me` 会返回 `OBJECT_AUTH_REQUIRED` 或上游错误。

## 业务对象

### `price`

- 业务输入：仓库地址 `assetra-graded-trading-card-prices-p-85084759@price=<数字卡片ID>`，例如 `...@price=87255`。地址中的数字必须是 Assetra 卡片 ID，可由搜索候选或 Assetra 卡片页面获得。
- 上游工具：`assetra_get_card`，对应原生工具 `get_card`，参数为 `{ "card": 数字卡片ID }`。
- 中间转换：解析 `price=<数字>`，把数字卡片 ID 作为 `card` 参数传入；只读取公开卡片报价，不预取成交明细、列表或证书信息。上游返回对象原样放入 `data`。
- 业务输出：`{ type: "price", data }`，`data` 为 `get_card` 返回的卡片报价对象，通常包含各分数档估值、参考图等字段；具体字段以上游实际响应为准。
- 失败：地址格式错误抛出 `OBJECT_INVALID_REF`；上游明确未找到时抛出 `OBJECT_NOT_FOUND`；其他上游失败抛出 `OBJECT_UPSTREAM`。

### `portfolio`

- 业务输入：`assetra-graded-trading-card-prices-p-85084759@portfolio=me`，表示当前已授权账户的个人收藏组合。
- 上游工具：`assetra_get_my_collection`，对应原生工具 `get_my_collection`，调用时传空参数对象，使用账户端点。
- 中间转换：不解析或改造收藏行，不把集合行拆成未声明的对象类型；上游返回的组合对象原样放入 `data`。该对象可能包含持有/已售卡片的行内记录以及组合汇总字段，具体以上游实际响应为准。
- 业务输出：`{ type: "portfolio", data }`。
- 失败：账户未授权、令牌失效或权限不足时抛出 `OBJECT_AUTH_REQUIRED`；其他上游失败抛出 `OBJECT_UPSTREAM`。此对象依赖 OAuth，未登录时不能读取。

## 搜索能力

- 搜索运行时身份：`gateway.search:assetra-graded-trading-card-prices-p-85084759`，与 manifest 的 `search_engines[0].id` 一致。
- 业务输入：查询字符串，例如 `Moonbreon`、`OP05-119 Luffy`、`Charizard PSA 10`。不要求调用者提供上游内部参数。
- 上游工具：`assetra_search_cards`，对应原生工具 `search_cards`，参数为 `{ "q": 查询字符串 }`。
- 中间转换：从 `structuredContent` 或文本内容 JSON 中定位卡片候选数组，读取 `id`、`card_id` 或 `cardId` 中的数字 ID，生成 `assetra-graded-trading-card-prices-p-85084759@price=<ID>` 引用；从卡名、系列、编号、年份、版本、语言、成交数字段拼接单行说明文本，避免换行把候选拆散。按 `recallLimit` 截断，默认 10，最多 50。不请求上游未记录的分页、筛选或额外参数。
- 业务输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`，每行一个候选；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不伪造候选或卡片 ID。

## 未实现的 `venue` 对象

任务背景列出了 `venue`，但现有上游证据只说明成交和在售搜索支持 `marketplace` 过滤参数，以及若干市场名称，没有提供可返回市场名录、单个市场详情或稳定市场 ID 的工具或响应 Schema。为避免猜测上游参数取值和响应结构，本包不声明 `venue` 对象，也不把筛选参数伪装成对象。需要按市场过滤时，应由上层在后续扩展中以有证据的上游筛选参数实现。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与本说明放入同一扩展目录，并确保入口为 `index.mjs`。
2. 网关按 `gateway.yaml` 启动远端 Streamable HTTP 绑定：公开工具指向 `https://assetra.co/mcp`，个人收藏工具指向 `https://assetra.co/mcp/account`。不需要 `npx` 或本地包依赖。
3. 为账户端点设置环境变量 `ASSETRA_ACCOUNT_AUTHORIZATION`。只使用公开搜索和 `price` 时无需该变量。
4. 扩展键必须保持 `assetra-graded-trading-card-prices-p-85084759`，不要改成下划线形式。

## 未实测与注意事项

- 本包依据任务给出的 Assetra README、技能文档和工具说明编写，编写时没有实际调用上游，也没有连接真实 OAuth 账户，因此搜索响应的具体字段名、`get_card` 的完整返回结构以及 `get_my_collection` 的实际组合结构均未在运行时验证。
- 搜索解析对常见候选数组位置和 `id`/`card_id`/`cardId` 字段做了兼容；若真实响应中没有这些字段，搜索会返回 `api` 错误而不是生成不可解析的引用。
- `portfolio=me` 只在已完成 OAuth 授权且网关能传递 Bearer 令牌时可读；未授权不属于公开数据缺失。
- 上游文档提示临时 `503` 可稍后重试，本适配器不自动重试，错误会返回给调用方。
- 所有价格均为美元；实时拍卖价格变化很快，引用数据时应保留读取时间。
