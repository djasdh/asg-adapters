# Coupang Korea (Studio 001) ASG 适配器

适配器 ID：`coupang-korea-studio-001-d6997213`

## 上游

- 上游服务：Coupang Korea MCP (Studio 001)，MCP Registry 名称 `dev.studio001/coupang-korea-mcp`
- 仓库：`https://github.com/studio001inc/coupang-korea-mcp`，版本 `1.2.1`
- 实际数据由 Apify Actor `studio001/coupang-search-detail-pro-api` 提供
- 证据中出现的两个原生工具：`fetch-actor-details` 与 `studio001--coupang-search-detail-pro-api`

## 地址

- 主地址：`https://coupang-korea-mcp.studio001.dev/mcp`
- 官方固定中转地址（文档中的替代用法）：`https://mcp.apify.com/?tools=fetch-actor-details,studio001/coupang-search-detail-pro-api`

`gateway.yaml` 使用主地址绑定两个原生工具。`fetch-actor-details` 用于运行时读取 Actor 输入 Schema，不需要凭据；Actor 工具用于搜索和按商品读取，需要 Apify 凭据。

## 部署

1. 将 `gateway.yaml` 片段合并到网关配置的 `search.sources` 与 `extensions` 下。
2. 设置环境变量 `APIFY_AUTH_HEADER`，其值应为完整的 Authorization 请求头，即 `Bearer <Apify API Token>`。Token 从 Apify Console → Settings → API & Integrations 创建。不要把真实凭据写进仓库或 `gateway.yaml`。
3. 重启网关。无需额外依赖，适配器为单文件 ESM。

`gateway.yaml` 中两个源分别对应一个原生工具，满足每个工具单独实例化的要求。

## 对象与搜索

- `coupang-korea-studio-001-d6997213@product=<productId>`：商品详情对象，包含标题、品牌、分类、链接、价格概览、评分、Rocket 标识、SKU 选项等。
- `coupang-korea-studio-001-d6997213@price=<productId>`：价格对象，包含售价、原价、折扣率、单位价、监控价格变动字段和 SKU 价格。
- `coupang-korea-studio-001-d6997213@stock=<productId>`：库存对象，包含整体库存状态和 SKU 库存；同时返回 `inStock`、`soldOut` 等字段。
- 搜索入口：`gateway.search:coupang-korea-studio-001-d6997213`，按关键词搜索，返回 `product` 引用；摘要为单行文本。

`productId` 必须是从上游搜索结果中取得的数字商品 ID。manifest 中的 `1234567890` 仅是地址格式示例，未确认对应真实在售商品；不要把它当作已核验存在的商品。

三个对象互相返回 `links`，用于跳转到同一商品的其他视图；这些链接均可由本适配器独立解析。

## 凭据要求与只读说明

- 列出工具、读取 Actor 输入 Schema（`fetch-actor-details`）无需凭据。
- 搜索和读取商品、价格、库存会运行 Apify Actor，必须提供 Apify API Token。缺少或无效凭据时，`resolve` 抛出带 `OBJECT_AUTH_REQUIRED` 的错误，搜索返回 `ok: false`。
- Actor 运行会计入调用方 Apify 账户费用，文档描述为按事件计费；本适配器不设置额外消费上限。
- 适配器只调用只读的查询能力，不调用任何写操作，也不使用需要持久监控状态的配置。`monitorName`、`onlyChanges` 等监控参数未实现。

## 实现要点

- 每次 `resolve` 或搜索都会独立完成调用，不依赖之前的搜索、会话或工具列表。
- 运行时先调用 `fetch-actor-details` 获取 Actor 的 `inputSchema`，再按 Schema 中的实际字段名映射关键词、商品 URL、数量限制和 `includeDetails`，减少对硬编码参数名的依赖。
- 响应优先读取 `structuredContent`，否则从文本内容解析 JSON；商品列表可从数组或常见包装字段中提取。
- 商品地址按 `https://www.coupang.com/vp/products/<productId>` 作为输入 URL；如果 Schema 不提供 URL 字段，则回退为按商品 ID 作为关键词查询并校验返回的商品 ID。
- 解析出的字段名依据上游 README 列出的字段（如 `productId`、`itemId`、`vendorItemId`、`salePrice`、`originalPrice`、`discountRate`、`unitPrice`、`stock`、`organicRank`、`includeDetails` 展开的 SKU 等），同时做了少量常见别名兼容。

## 未实测情况

以下内容未在真实 Apify Token 和真实 Actor 运行结果上验证：

- 实际 Actor `inputSchema` 的字段名、数组/对象形态，以及关键词搜索和商品 URL 查询是否分别受支持。
- Actor 返回数据集在 MCP 响应中的实际包装路径（`structuredContent`、JSON 文本或其他结构）及字段大小写。
- 商品 URL 过滤是否能命中目标商品；如果输入 URL 字段或返回 ID 字段与预期不同，可能返回 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_NOT_FOUND`。
- 示例商品 ID 未验证存在；评分、库存、Rocket、价格等字段在真实结果中的具体类型和可选性。
- 上游返回错误文本时的鉴权错误识别规则是否覆盖所有情况。
- 上游实际计费金额与超时时间是否适合高并发调用；当前 `timeout_ms` 为 Actor 源设置的 120000 毫秒未做压力验证。
- 固定中转地址 `mcp.apify.com` 的 OAuth 用法未在网关中实现，网关只使用主地址加 Token 请求头。
