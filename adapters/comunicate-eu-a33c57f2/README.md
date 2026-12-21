# Comunicate.eu 适配器（`comunicate-eu-a33c57f2`）

## 定位

本适配器只暴露只读的公开业务能力，不暴露账户工具、草稿写入、订单、付款或任何会产生副作用的工具。

上游是远端 MCP 服务 `https://app.comunicate.eu/mcp`。本包使用其中四个公开只读原生工具：

- `search_catalog`
- `get_site`
- `plan_budget`
- `list_campaign_types`

这四个工具按上游文档无需账户即可读取；适配器不会调用需要 API key 或 OAuth 的工具。

## 对外业务能力

### 1. 搜索：`gateway.search:comunicate-eu`

- **业务输入**：一个文本查询 `query`，以及可选的召回数量 `options.recallLimit`。
- **上游调用**：`search_catalog({ search: query, limit })`。
- **参数处理**：查询文本会去除换行并截断到 120 字符；召回数限制在公开目录允许的 `1..20`，未提供时使用 `10`。
- **业务输出**：单行文本候选列表。每个候选：
  - `ref`：`comunicate-eu-a33c57f2@news=<domain>`，可直接传给 `resolve` 冷启动读取站点详情；
  - `text`：站点名称、域名、DA/DR 和可读的最低公开价格摘要。
- **说明**：只做文本搜索，不把上游所有筛选参数逐个照搬成适配器参数；需要进一步筛选或比较时，由 Agent 读取候选对象后在 Python 中处理。

### 2. 对象 `news`：目录站点

- **地址**：`comunicate-eu-a33c57f2@news=<domain>`
- **业务输入**：站点主域名，例如 `topantreprenor.ro`。
- **上游调用与转换**：
  1. 先用 `search_catalog({ search: host, limit: 20 })` 按域名查找候选；
  2. 仅在结果中精确匹配规范化后的域名，取出 `id`；
  3. 再用 `get_site({ siteId: id })` 读取该站点完整公开详情。
- **业务输出**：`get_site` 的 `structuredContent`，包含站点 ID、名称、URL、分类、DA/DR、各活动类型价格、链接政策、最大链接数、规则和付款可用性等字段。
- **失败条件**：地址不是有效域名时返回 `OBJECT_INVALID_REF`；目录中不存在精确域名时返回 `OBJECT_NOT_FOUND`；上游认证异常时可能返回 `OBJECT_AUTH_REQUIRED`。
- **关联对象**：本对象不预取其他对象，也不自动读取日志或写入数据；调用者拿到站点结果后可继续搜索或读取其他显式对象。

### 3. 对象 `price`：按预算生成的公开投放方案

- **地址**：`comunicate-eu-a33c57f2@price=<bugetLei>`
- **业务输入**：正数预算，单位为 lei，最多两位小数，范围 `0 < bugetLei <= 1000000`。
- **上游调用**：`plan_budget({ bugetLei })`。
- **业务输出**：上游方案对象，包含预算是否可行、摘要、推荐/高级/经济套餐、最多文章数、税率、可继续排除的域名列表和提示。
- **说明**：对象地址只携带预算，其他筛选条件保持上游公开默认值；不会擅自选择某个套餐或站点，套餐选择由 Agent 根据返回内容决定。

### 4. 对象 `release`：公开活动类型的文本要求

- **地址**：`comunicate-eu-a33c57f2@release=<campaignType>`
- **业务输入**：活动类型标识，例如 `PRESS_RELEASE`、`SEO`、`BRAND_AWARENESS`。
- **上游调用与转换**：调用 `list_campaign_types({})`，在返回的 `items` 中按 `id` 精确匹配（大小写不敏感），返回该活动类型条目。
- **业务输出**：对应活动类型的 `id`、摘要、必须满足和禁止出现的内容。
- **失败条件**：格式不是活动类型标识时返回 `OBJECT_INVALID_REF`；上游列表中没有该标识时返回 `OBJECT_NOT_FOUND`。

## 部署

- `asg-extension.json` 为 V2 manifest，入口为单文件 ESM `index.mjs`，无第三方依赖。
- `gateway.yaml` 为每个原生工具分别绑定一个远端 HTTP MCP 实例，并以 `adapter_only: true` 放入私有 `search.sources`：
  - `comunicate_eu_search_catalog`
  - `comunicate_eu_get_site`
  - `comunicate_eu_plan_budget`
  - `comunicate_eu_list_campaign_types`
- 扩展键严格使用 adapterId `comunicate-eu-a33c57f2`，其 `mcp_sources` 包含且仅包含上述四个已声明来源。
- 远端传输地址为 `https://app.comunicate.eu/mcp`，超时时间为 `30000` 毫秒。

## 凭据要求

- 所选四个工具均为公开只读工具，**不需要 API key、OAuth 或 Cookie**，因此 `gateway.yaml` 未配置认证头。
- 不应在本包文件中写入真实凭据。如果私有部署需要为其他上游工具补充认证，只能在部署环境中以类似 `Authorization: "env:NAME"` 的占位方式注入，不能写入实际密钥。
- 公开目录可能存在上游限流；适配器把上游错误转为搜索结果失败对象或对象读取异常，不把错误文本伪装成业务数据。
- 账户余额、文章草稿、订单和发布状态等属于账户能力，本适配器不提供；下单或付款也不在本包能力范围内。

## 未实测情况

- 本包未连接真实远端 MCP 端点，也未经过实际 ASG 网关加载器端到端实测；字段解析、错误处理和引用格式依据提供的 `tools.json`、README 与 Schema 实现。
- 搜索样例 `turism`、`sanatate` 来自上游文档示例；`PRESS_RELEASE` 来自上游公开活动类型枚举；`price=1000` 基于公开工具 `plan_budget` 的预算参数。
- `news=topantreprenor.ro` 依据上游文档中自有网络示例 slug `topantreprenor-ro` 推导域名。如果线上公开目录当前不包含该域名，按实现会返回 `OBJECT_NOT_FOUND`，而不是返回近似匹配的第一项。
- 上游返回结构若与文档 Schema 出现差异，`resolve` 或搜索会明确失败，不会构造空壳对象或伪造 ID。
