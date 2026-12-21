# AppStorePulse x402 适配器

适配器身份：`appstorepulse-x402-178955e9`  
上游平台：`AppStorePulse x402`（远端 Streamable HTTP MCP，`https://appstore.psyverse.fun/mcp`）  
实现范围：只绑定上游可免费只读调用的三个工具；不绑定需要 x402 链上支付的付费工具。

## 一、对象与地址

所有地址均为“适配器身份@对象地址”，可冷启动直接读取，不依赖先前搜索或会话。

| 对象 type | 地址格式 | 直接可读示例 |
| --- | --- | --- |
| `product` | `product=<两位国家代码>:<5-15位数字 trackId>` | `appstorepulse-x402-178955e9@product=us:389801252` |
| `review` | `review=<两位国家代码>:<5-15位数字 trackId>` | `appstorepulse-x402-178955e9@review=us:389801252` |
| `search-result` | `search-result=<两位国家代码>:<1-25的limit>:<URL编码关键词>` | `appstorepulse-x402-178955e9@search-result=us:10:ai%20note%20taker` |

`trackId` 使用上游支持的数字 App Store 应用 ID；国家代码统一转小写，默认示例为 `us`。上游支持任意合法两位 Apple storefront 代码，但适配器不提供国家/店面列表接口，因此未虚构 `store` 对象。

### 1. `product` 应用档案

- 业务输入：`country`（两位国家代码）与 `trackId`（5-15 位数字）。调用者无需提供上游的 `apps.apple.com` URL 或内部标识，适配器直接以数字 `id` 和 `country` 调用上游。
- 上游工具：`audit_appstore_product`。
- 必要中间转换：解析地址为 `{country, trackId}`；调用 `audit_appstore_product({id: trackId, country})`；优先读取 MCP `structuredContent`，否则解析 `content[0].text` 的 JSON；校验返回的 `trackId` 与请求一致。
- 输出：`{type: "product", data, links}`。`data` 为上游返回的应用档案与 ASO 审计结果，保留 `trackId`、`trackName`、`sellerName`、价格、评分、版本、更新时间、ASO 分数、机会列表、`auditReceipt` 等字段。
- links：`reviews` 指向同一国家与应用 ID 的 `review` 引用，不预取评论数据。

### 2. `review` 评论分析

- 业务输入：`country` 与 `trackId`，与 `product` 相同。
- 上游工具：`mine_appstore_reviews`。
- 必要中间转换：解析地址并直接调用 `mine_appstore_reviews({id: trackId, country})`；解析结构化响应；校验返回的 `trackId` 与请求一致。
- 输出：`{type: "review", data, links}`。`data` 是上游评论痛点聚合报告，包括 `reviewsAnalyzed`、`starHistogram`、`negativeSharePct`、`positiveSharePct`、`topPainClusters`、`featureRequests`、`productOpportunitySummary`、`recentLowStarSamples` 与 `auditReceipt`，不是单条评论的原始数据库记录。
- links：`product` 指回同一国家与应用 ID 的应用档案。

### 3. `search-result` 关键词搜索结果页

- 业务输入：`country`、`limit`（1-25）与关键词 `term`（长度 2-120，地址中 URL 编码）。
- 上游工具：`search_appstore_competitors`。
- 必要中间转换：解析地址，解码并去除关键词首尾空白；直接调用 `search_appstore_competitors({term, country, limit})`；将 `competitors` 中每条带合法 `trackId` 的记录补充一个可解析的 `ref` 字段，指向对应 `product`。
- 输出：`{type: "search-result", data}`。`data.competitors` 保留上游的排名、名称、开发者、价格、评分、评分数、分类、更新时间等字段，并内嵌应用引用；没有独立地址的行内嵌在该专用对象中。上游没有提供下一页游标，因此不生成 `next`/`prev`。
- 不预取任何竞品详情；调用者可按 `competitors[].ref` 继续读取。

## 二、搜索能力

- 引擎声明：`id = "gateway.search:appstorepulse-x402"`，`group = "gateway.search"`，`name = "appstorepulse-x402"`，与 manifest 的 `search_engines[].id` 一致。
- 业务输入：`query`。默认使用美国店面；如需其他国家店面，可使用明确前缀 `国家代码: 关键词`，例如 `gb: habit tracker`。`options.recallLimit` 转为 1-25 的上游 `limit`，默认 10。
- 上游工具：`search_appstore_competitors`。
- 中间转换：解析可选国家前缀；校验关键词长度；把上游 `competitors` 转为搜索候选列表，每项为 `{ref, text}`，其中 `ref` 是可直接读取的 `product` 引用，`text` 是单行候选摘要（排名、名称、开发者、价格、评分、评分数、分类）。只返回候选，不擅自选取首项，不读取候选详情。
- 输出：成功时 `{ok: true, latencyMs, results: [{ref, text}]}`；失败时 `{ok: false, latencyMs, error: {kind: "api", message}}`。搜索无结果时返回空候选数组。
- 示例查询：`ai note taker`、`gb: habit tracker`。

## 三、错误处理

- 地址格式或字段不合法：抛出带 `OBJECT_INVALID_REF` 的错误。
- 上游明确返回没有应用档案等未找到错误：抛出带 `OBJECT_NOT_FOUND` 的错误。
- 上游返回支付、鉴权类错误：抛出带 `OBJECT_AUTH_REQUIRED` 的错误。
- 网络、MCP 调用或其他上游失败：抛出带 `OBJECT_UPSTREAM_ERROR` 的错误。
- 上游工具错误不会被包装成对象数据；搜索运行时把错误转换为 `{ok:false, error:{kind:"api", message}}`。

## 四、部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 中三个 `mcp_sources` 合并到网关配置；每个上游原生工具对应一个独立 `adapter_only` 实例，统一使用远端 `https://appstore.psyverse.fun/mcp`，无需本地 npm 命令。
3. `extensions` 的键必须保持为 `appstorepulse-x402-178955e9`，`mcp_sources` 必须包含且只引用本适配器已声明的三个源；不要改成下划线或其他名称。
4. 凭据要求：本适配器使用的三个上游工具为免费只读工具，按上游证据不需要 API Key、OAuth 或登录凭据，也无需在网关中配置 Authorization 头。本文件不包含任何实际凭据。
5. 未绑定 `paid_appstore_product`、`paid_appstore_search`、`paid_appstore_reviews`。这些工具需要调用方提供 Base USDC 的 x402 支付签名，静态环境变量或普通 MCP 凭据无法替代每次请求的支付载荷，因此未纳入。

## 五、未实测与已知限制

- 本次按题目提供的源码与接口证据实现，未连接线上 `https://appstore.psyverse.fun/mcp` 实测，示例地址需在部署后由网关结合上游可用性验证。
- 上游免费响应格式按源码中的 `okResult` 推断：可能存在 `structuredContent`，也可能只在 `content[].text` 中返回 JSON；实现同时兼容两种形式。
- `review` 对象是上游聚合后的评论痛点报告，不提供逐条评论的独立读取地址。
- `store` 未实现：上游仅接受 `country` 参数，未提供可独立读取的店面对象或店面清单。
- 搜索结果不保证非空；“没有结果”是正常空候选，不等同于对象不存在。
