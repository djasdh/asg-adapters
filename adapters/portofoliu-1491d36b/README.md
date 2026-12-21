# Portofoliu MCP 适配器（portofoliu-1491d36b）

## 身份与边界

- 适配器 ID：`portofoliu-1491d36b`
- 上游 MCP 服务：`app.portofoliu/portofoliu`（Portofoliu）
- 上游地址：`https://mcp.portofoliu.app/mcp`
- 传输方式：远端 Streamable HTTP，认证为 OAuth 2.1 + PKCE 后的成员授权连接。
- 本适配器只读，不调用 `upsert_*`、`manage_alert`、`delete_alert`、`record_research_note` 等写工具，也不发起任何交易或资金操作。
- 不提供 `music-track`：上游工具列表、目录树和 Schema 中均没有音乐或曲目对象及相关工具，不能伪造该类型。
- 不提供搜索能力：上游没有针对本适配器对象的文本搜索工具；`list_research` 仅按状态分页列出研究笔记，不是通用查询接口，因此没有把它包装成搜索。
- 不提供 `note` 列表分页对象：`note` 使用上游可直接按 ID 读取的 `get_research_note`；`note=<id>` 的 ID 由 Portofoliu 页面或平台已有 ref 提供。

## 对象、输入、输出与上游工具

### `portofoliu-1491d36b@alert=inbox`

- 业务输入：固定地址 `alert=inbox`，无参数。
- 输出：`{ "type": "alert", "data": { "alerts": {...}, "recentEvents": {...} } }`。`alerts` 与 `recentEvents` 都是 `rowPage`：`{ rows, returned, total, truncated, note? }`；每行至少包含整数 `id`，其余字段按上游实际返回保留。
- 上游工具：`list_alerts`，经 gateway source `portofoliu_list_alerts` 调用，参数 `{}`，使用上游默认 `limit` 与 `eventLimit`。
- 中间转换：
  - 从 MCP 响应的 `structuredContent` 取数据；若没有结构化内容，则解析 `content` 中的文本 JSON。
  - 校验 `alerts`、`recentEvents` 均为带 `rows`、`returned`、`total`、`truncated` 的页对象，且每行 `id` 为整数。
  - 上游不支持按预警 ID 单独读取，也没有预警列表游标参数，因此不生成 `alert=<id>` 引用；预警规则和事件行内嵌在 `data` 中，由 Agent 在 Python 中筛选。

### `portofoliu-1491d36b@note=<id>`

- 业务输入：地址中的 `<id>` 为正整数，来自上游研究笔记 ID。
- 输出：`{ "type": "note", "data": <get_research_note 返回的完整研究笔记> }`。至少包含 `id`、`company`、`memberText`；`memberText` 中的 `thesis`、`bullCase`、`bearCase` 为字符串或 `null`，其他字段按上游返回保留。
- 上游工具：`get_research_note`，经 gateway source `portofoliu_get_research_note` 调用，参数 `{ id: Number(id) }`。
- 中间转换：
  - 直接按 `id` 冷启动读取，不依赖先调用列表工具。
  - 校验返回对象的 `id` 与请求一致、`company` 为字符串、`memberText` 含三个可空正文字段。
  - 上游返回“No research note ... exists”等未找到信息时映射为 `OBJECT_NOT_FOUND`；认证失败映射为 `OBJECT_AUTH_REQUIRED`。

### `portofoliu-1491d36b@price=log`

- 业务输入：固定地址 `price=log`，无参数。
- 输出：`{ "type": "price", "data": <list_price_log 返回的一页刷新尝试记录> }`。数据包含 `rows`、`returned`、`total`、`truncated`、可选的 `note`；每行代表一次价格刷新尝试，字段为 `id`、`symbol`、`source`、`ok`、`message`、`at`，允许 `null`。
- 上游工具：`list_price_log`，经 gateway source `portofoliu_list_price_log` 调用，参数 `{ limit: 25 }`。
- 中间转换：
  - 校验返回对象为合法的 `rowPage`，且每行 `id` 为整数。
  - 该对象是价格刷新日志，不是实时行情报价；上游没有 `get_price` 或按价格记录 ID 单独读取的工具，因此不生成 `price=<id>` 引用，记录行内嵌在 `data.rows` 中。
  - 上游没有价格日志游标参数；返回 `truncated: true` 时只表示当前页被截断，后续筛选或汇总由 Agent 在 Python 中处理。

## 错误映射

- `OBJECT_INVALID_REF`：地址格式不属于 `alert=inbox`、`note=<正整数>`、`price=log`。
- `OBJECT_NOT_FOUND`：`get_research_note` 明确表示该研究笔记不存在。
- `OBJECT_AUTH_REQUIRED`：上游返回未认证、无效令牌、401/403 等需要有效 Portofoliu 授权的情况。
- `UPSTREAM_BAD_RESPONSE`：上游响应不符合上述 Schema 或文本内容不是 JSON。
- `UPSTREAM_ERROR`：其他上游调用失败。

## 部署与凭据要求

- 适配器通过 `gateway.yaml` 绑定三个只读工具 source：
  - `portofoliu_get_research_note` → `get_research_note`
  - `portofoliu_list_alerts` → `list_alerts`
  - `portofoliu_list_price_log` → `list_price_log`
- 上游是远端 HTTP MCP，不需要本地 `npx` 进程。
- 所有对象读取都需要有效 Portofoliu 成员授权。Portofoliu 使用 OAuth 2.1 + PKCE，连接需由成员登录并批准。
- `gateway.yaml` 通过请求头 `Authorization: env:PORTOFOLIU_AUTHORIZATION` 注入凭据。部署环境必须提供：
  - `PORTOFOLIU_AUTHORIZATION`：完整请求头值，格式为 `Bearer <OAuth access token>`。
  - 不要把真实 token 写入仓库、README 或任何提交文件。
- 令牌过期或被撤销时，上游会返回认证错误；应通过 Portofoliu 重新授权并更新安全环境变量。上游没有无需凭据即可读取的公开动态数据示例。

## 未实测情况与限制

- 本适配器生成时未使用真实 Portofoliu 凭据连接线上服务，因此未对实际成员账本执行端到端读取测试。
- 清单中的 `note=1` 是地址格式示例；若该成员没有 ID 为 1 的研究笔记，会返回 `OBJECT_NOT_FOUND`。`alert=inbox` 与 `price=log` 为固定地址，在凭据有效时应可直接读取，即使返回空页。
- `alert=inbox` 使用上游默认分页参数；上游 `list_alerts` 没有游标，若预警数超过默认返回上限，只能看到当前页，超出部分不会在本对象中出现。
- `price=log` 每次最多请求 25 行，且使用上游 `list_price_log` 的默认排序与筛选行为；该对象不能替代实时报价，也没有按记录 ID 的单条读取能力。
- 若后续上游新增音乐曲目工具或通用搜索工具，需要依据新的工具 Schema 另行扩展。
