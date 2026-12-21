# Needle 扩展包（adapterId: needle-fe9d0660）

## 身份与范围

- 适配器身份是 `needle-fe9d0660`，取自任务给定的 `adapterId`。
- 上游平台是 Needle；线索数据来自 Hacker News、论坛与社区。平台名与适配器身份分开，网关扩展键、manifest `id` 和地址前缀均使用适配器身份。
- 仅封装只读业务能力：读取一页线索、读取品牌目录、按品牌 ID 精确读取一个品牌。
- 不封装 `draft_reply`、`update_lead_status`、`record_lead_outcome` 等写入、回复生成或状态变更工具，也不调用 `get_usage`。
- 未声明 `search` 引擎：节选中没有给出可接收自由查询词的搜索工具及入参，`get_trending_problems` 只出现 `limit` 与可选 `category`，不足以实现真实查询搜索，因此不伪造 `provides: ["search"]`。

## 清单对象与示例

### `news`

- 业务含义：一页 Needle 线索，每条线索是社区中的帖子或评论摘要。
- 地址格式：`needle-fe9d0660@news=since=<24h|7d|30d>&limit=<1-50>[&tier=all|hot_lead|worth_engaging][&status=all|replied][&intent_type=pain|question|switching][&platform=<network>]`。
- 直接可用格式示例：
  - `needle-fe9d0660@news=since=24h&limit=30&tier=all&status=all`
  - `needle-fe9d0660@news=since=7d&limit=50&intent_type=pain`
  - `needle-fe9d0660@news=since=7d&limit=50&intent_type=question`
- 输出：`type: "news"`，`data.view` 为 `"leads"`，`data.query` 是实际传给上游的筛选参数，`data.leads` 是内嵌的原始线索对象数组，`data.returned` 是本页条数。
- 空结果是合法结果：没有匹配线索时 `data.leads` 为 `[]`，不视为对象不存在。

### `product`

- 业务含义：Needle 账号跟踪的品牌或产品。
- `needle-fe9d0660@product=all`：返回品牌目录，输出 `type: "product"`、`data.view: "catalog"`、内嵌的 `data.brands` 与 `data.returned`。
- `needle-fe9d0660@product=brand_id=<brand_id>`：先用 `list_brands` 读取目录，再按 `brand.brand_id` 精确匹配。恰好匹配一个时输出 `data.view: "product"` 和 `data.brand`；零个匹配抛 `OBJECT_NOT_FOUND`，多个匹配抛 `OBJECT_UPSTREAM_INVALID`，不取第一项。
- 示例 `needle-fe9d0660@product=all` 是可直接解析的目录入口；节选没有提供可写死的真实 `brand_id`，因此不伪造单个品牌示例。单个品牌地址中的 ID 应来自运行时 `product=all` 返回的 `brand_id`。

## 上游工具与转换

| 私有网关源 | 上游工具 | 业务用途 | 入参转换 | 输出解析 |
| --- | --- | --- | --- | --- |
| `needle_get_leads` | `get_leads` | `news` 线索页 | 地址键值解析、白名单校验、枚举校验、`limit` 限制为 1–50；只把地址中出现的参数传给上游 | 读取 `structuredContent`，否则解析首个文本 content 的 JSON；取顶层 `leads` 数组或直接数组 |
| `needle_list_brands` | `list_brands` | `product` 品牌目录与单品牌读取 | 调用参数固定为 `{}`，无内部 ID 生成 | 读取 `structuredContent`，否则解析文本 JSON；取顶层 `brands` 数组或直接数组；单品牌在适配器内做 `brand_id` 精确匹配 |

转换边界：

- 调用者只使用 `news=...`、`product=all` 或 `product=brand_id=...` 地址，不需要先调用其他工具获取内部 ID。
- `product=brand_id=...` 必须读取 `list_brands` 才能取到品牌字段，精确匹配转换在 `index.mjs` 内完成。
- 没有跨对象预取，没有读取 `get_lead`、`get_market_report` 或 `get_trending_problems`。线索和品牌记录直接内嵌在对应业务对象的 `data` 中，因为没有可查证的独立行读取入参，不生成不可解析的引用。
- 当前不生成 `links.next`：节选出现 `get_leads` 输出字段 `next_cursor`，但没有给出翻页输入参数名，因此不猜测 `cursor` 等入参；每次读取最多 50 条。
- `platform` 仅原样传给已由变更记录确认存在的 `get_leads.platform`，不维护内部网络 ID 映射。

## 错误处理

- `OBJECT_INVALID_REF`：地址格式错误、参数重复或为空、枚举不支持、`limit` 超出 1–50、`brand_id` 字符不符合地址约束。
- `OBJECT_AUTH_REQUIRED`：上游返回 `invalid_token`、`unauthorized`、`api_plan_required` 等授权或套餐错误，或 HTTP 401/403 对应错误。
- `OBJECT_NOT_FOUND`：指定 `brand_id` 在 `list_brands` 结果中不存在。
- `OBJECT_UPSTREAM_ERROR`：上游工具失败、响应缺失或网关未提供 `ctx.mcp.call`。
- `OBJECT_UPSTREAM_INVALID`：上游成功响应无法解析为 JSON、缺少 `leads` 或 `brands` 数组、数组含非对象记录、同品牌 ID 不唯一。

错误消息会保留上游错误文本前缀以便排查；代理或账号敏感信息不应写入地址。

## 部署与凭据

1. 网关需支持 Streamable HTTP 远端 MCP 源，并加载本目录的 `gateway.yaml` 与 `index.mjs`。
2. Needle 的 README 明确要求认证：可使用 Needle 账号 OAuth，或使用 Needle 设置中的 API Key。当前网关配置采用静态请求头，因此使用 API Key。
3. 部署时设置环境变量 `NEEDLE_AUTHORIZATION`，其值必须是完整的请求头值，形如 `Bearer <Needle API Key>`，不要把密钥写入仓库或 `gateway.yaml`。
4. API Key 从 Needle 的 Settings → API & MCP 获取。访问 `get_leads` 与 `list_brands` 需要有效订阅、未结束的试用或可用套餐权限；无权限时返回 `OBJECT_AUTH_REQUIRED`。
5. 浏览器 OAuth 流程未实现：`gateway.yaml` 只能声明静态 `env:` 请求头，节选未说明如何在单源网关中完成交互式 OAuth。

## 未实测说明与限制

- 未对 `https://api.useneedle.net/mcp` 做真实联网调用：环境没有 Needle 账号或 API Key，不能验证响应样本、实际品牌 ID 或实际线索条数。
- 上述示例地址均按节选中的工具名、字段名和参数示例构造，语法上可直接解析；在有效账号下 `news` 可能返回空数组，`product=all` 也可能返回空目录，这属于真实账号数据状态，不代表地址无效。
- 未猜测 `get_lead` 的入参名，因此不提供按单个线索 ID 冷启动读取的对象能力；未猜测翻页入参，因此只提供单页读取。
- 节选未给出完整上游 JSON Schema，代码对成功响应做了宽松但明确的数组结构校验，并保留原始记录字段，不重命名字段、不推断缺失字段。
- 函数圈复杂度均控制在 7 以内，无第三方依赖，仅使用 `ctx.mcp.call` 只读访问上游。
