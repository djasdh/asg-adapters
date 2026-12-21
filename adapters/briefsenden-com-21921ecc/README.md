# briefsenden-com-21921ecc

briefsenden.com 的只读 ASG 适配器。对外只提供业务对象读取和候选搜索，不暴露发信、预览、改地址、删地址、设置默认发件人等写操作。

## 业务输入与输出

### 搜索

- 扩展 manifest 的 `provides` 包含 `search`。
- 搜索入口：`engine.id = "gateway.search:briefsenden"`，`engine.group = "gateway.search"`，`engine.name = "briefsenden"`，与 manifest 的 `search_engines[0].id` 一致。
- 输入：`query`（必填，非空字符串）；`options.recallLimit`（可选，默认 10，最大截断为 50）；`ctx.mcp.call` 可用。
- 输出：成功为 `{ ok: true, latencyMs, results: [{ ref, text }] }`，每个 `text` 为单行摘要；失败为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 数据来源：
  - 调用 `list_letters`，参数 `{ search: query, take: limit }`，返回匹配信件。
  - 调用 `list_addresses`，无业务参数，拉取账户地址簿后在适配器内按查询词做大小写不敏感的包含匹配，返回匹配地址。
  - 两个列表调用使用 `Promise.allSettled` 合并：任一成功即可返回候选，两项都失败才返回错误。这样缺少某个读取权限时，另一类对象仍可被搜索到。
- 结果引用：
  - 信件候选：`briefsenden-com-21921ecc@post=<id>`。
  - 地址候选：`briefsenden-com-21921ecc@address=<id>`。
- 不返回不可解析的引用：上游记录没有合法 `id` 时跳过该行。

### 对象读取

| 业务地址 | 返回类型 | 上游能力 | 中间转换 |
|---|---|---|---|
| `briefsenden-com-21921ecc@post=<id>` | `post` | `get_letter`，参数 `{ id }` | 直接返回上游信件对象作为 `data`。上游 `isError` 时映射错误码。 |
| `briefsenden-com-21921ecc@post_list=page:<n>` | `post_list` | `list_letters`，参数 `{ skip: (n-1)*20, take: 20 }` | 将每封信转为 `{ ref, text }` 引用记录；返回 `data.items`。本页满 20 条时给 `links.next`，`page > 1` 时给 `links.prev`。 |
| `briefsenden-com-21921ecc@address=<id>` | `address` | `list_addresses`，参数 `{}` | 拉取地址簿后按 `id` 精确匹配，命中唯一记录才返回；找不到抛 `OBJECT_NOT_FOUND`。 |
| `briefsenden-com-21921ecc@address_book=page:<n>` | `address_book` | `list_addresses`，参数 `{}` | 上游未提供地址分页参数，适配器按每页 25 条在本地切片并生成 `links.next/prev`。 |

- 单对象未知地址、非法 ID、非法页码抛 `OBJECT_INVALID_REF`。
- `get_letter` 或列表工具返回 `isError` 且文本包含未授权、权限、401、403、API key、OAuth、token 等信号时抛 `OBJECT_AUTH_REQUIRED`。
- 上游明确返回 not found、404 等信号时抛 `OBJECT_NOT_FOUND`。
- 其他上游错误或无法解析的响应抛普通错误或 `OBJECT_UPSTREAM`，不会把错误响应当成业务对象。
- 不提供跨对象拼接内容、全文分析、导出或筛选功能；这些由 Agent 在 Python 中基于返回对象和 `links` 决定。列表分页不会预取下一页。

## 上游工具与清单

只使用以下只读 MCP 工具：

| 配置源键 | 上游 MCP 工具 | 用途 |
|---|---|---|
| `briefsenden_list_letters` | `list_letters` | 搜索信件、分页读取信件列表 |
| `briefsenden_get_letter` | `get_letter` | 按 ID 读取单封信件 |
| `briefsenden_list_addresses` | `list_addresses` | 搜索或读取地址簿 |

上游工具名依据仓库技能文档中的工具表与参数说明。`list_letters` 的 `status`、`search`、`skip`、`take`（最大 100）以及 `get_letter` 的 `id` 有直接文档证据；`list_addresses` 只按无参数读取实现，不假设未在节选中出现的搜索参数或分页参数。列表响应兼容顶层数组或常见的 `letters`、`items`、`addresses` 包装键。

## 为什么没有 email 与 pdf 对象

- `email`：节选只把电子邮件用作发件人联系字段和测试信投递渠道，没有可只读拉取邮件内容的 MCP 工具，也没有独立邮件记录地址。因此不声明 `email` 类型，避免空壳对象。
- `pdf`：PDF 是 `preview_letter`、`send_letter` 的输入材料；节选没有按 ID 读取或下载已发送 PDF 的 MCP 工具。试读返回的预览图或临时 `previewId` 也不是可冷启动读取的业务对象。因此不声明 `pdf` 类型。
- 同样未暴露 `estimate_cost`、`get_balance`、`list_sender_profiles` 及所有写工具，因为它们不属于本次要交付的四个业务对象，且写操作不符合只读能力范围。

## 部署

1. 将本扩展包放入网关的扩展目录。
2. 确认 manifest 的 `id` 与 `gateway.yaml` 中 `extensions` 的键同为 `briefsenden-com-21921ecc`。
3. 网关加载 `gateway.yaml` 片段。三个源都绑定到远端 HTTP MCP：`https://www.briefsenden.com/mcp`，超时 30 秒。
4. 设置环境变量 `BRIEFSENDEN_API_KEY`，值为 briefsenden.com 账户的 API key（通常为 `bv_live_…` 或 `bv_test_…`）。网关通过 `X-Api-Key: env:BRIEFSENDEN_API_KEY` 注入请求头。
5. 搜索入口由网关按 `gateway.search:briefsenden` 暴露。

## 凭据要求

- 所有上游读取都需要 briefsenden.com 账户凭据；没有无凭据可成功读取的公开动态数据。
- 上游同时支持 OAuth 2.0 访问令牌或 `X-Api-Key`。本网关绑定只实现 `X-Api-Key` 环境变量方式，不包含 OAuth 流程。
- 建议优先使用测试账户或 `bv_test_…` 密钥验证只读调用；生产密钥可能读取真实通信录和真实信件状态。
- README 与配置中不包含实际密钥，密钥只能通过 `BRIEFSENDEN_API_KEY` 环境变量提供。
- 若账户或密钥缺少 `letters:read`、`addresses:read` 等权限，适配器按上游错误文本返回 `OBJECT_AUTH_REQUIRED`；搜索会在某一类权限缺失时保留另一类成功结果。

## 示例与未实测说明

- `post` 和 `address` 的示例 UUID 只用于表达可解析的引用格式，并不是已核实的真实业务 ID；真实 ID 应来自搜索结果、`post_list` 或 `address_book` 返回的 `ref`。
- `post_list=page:1` 与 `address_book=page:1` 是可直接冷启动解析的集合地址，但同样需要账户凭据。
- 未在真实 briefsenden.com 账户和真实 API key 下实测。以下内容需要联调确认：
  - 上游 MCP 的 `structuredContent` 或文本 JSON 实际包装形状；
  - `list_addresses` 是否返回全部地址、是否受账户规模限制，以及记录中是否始终有 `id`；
  - `get_letter` 找不到记录时的实际错误文本；
  - 网关对远端 HTTP MCP 的会话初始化与超时行为。
- 若实际响应使用其他包装键，应只调整 `toList` 的兼容键，不要改变对象 ID 或把上游错误包装成数据。
