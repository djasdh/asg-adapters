# web-data-f2b130b4（Web Data Tools 适配器）

## 上游

- 上游仓库：`cardinelabs/web-tools-mcp`（修订 `8d42eec27e11e6a921a2bb13445e9e6ddf32814e`）
- MCP 服务名：`io.github.cardinelabs/web-tools-mcp`，版本 `0.1.0`
- 传输方式：Streamable HTTP
- 地址：`https://cardine-labs--web-tools-mcp.apify.actor/mcp`
- 适配器调用以下三个只读原生工具，每次调用将任务交给调用者自己的 Apify 账户运行对应 Actor：
  - `search_company_jobs`：公司招聘板职位
  - `check_shop_prices`：Shopify / WooCommerce 公开商品价格
  - `read_news_feeds`：RSS / Atom 源文章

## 对象与地址

| 类型 | 地址格式 | 示例 | 上游工具与参数 |
| --- | --- | --- | --- |
| `company` | `web-data-f2b130b4@company=<ats>:<board>` | `web-data-f2b130b4@company=greenhouse:stripe` | `search_company_jobs`，`companies:["<ats>:<board>"]`，`maxJobs:200` |
| `price` | `web-data-f2b130b4@price=<店铺域名或URL>` | `web-data-f2b130b4@price=allbirds.com` | `check_shop_prices`，`shops:["https://…"]`，`maxProductsPerShop:250` |
| `rss-feed` | `web-data-f2b130b4@rss-feed=<RSS/Atom URL>` | `web-data-f2b130b4@rss-feed=https://hnrss.org/frontpage` | `read_news_feeds`，`feeds:["…"]`，`maxArticles:100` |

说明：

- `company` 的 `<ats>` 仅支持 `greenhouse`、`lever`、`ashby`，`<board>` 需符合上游 `[A-Za-z0-9_.-]+`。
- `price` 与 `rss-feed` 的域名或 URL 会被规范化为 `http(s)` 地址；未写协议时补 `https://`。
- 地址直接编码上游必需的目标（招聘板、店铺、源 URL），因此可冷启动 `fetch`/`resolve`，不依赖搜索或会话状态。
- 上游工具返回的条目字段以实际响应为准；适配器将条目数组放在 `jobs`、`products` 或 `articles` 中。若上游响应不是可解析的 JSON，则把实际返回文本保留在 `text` 字段。未编造任何条目或 ID。
- 未提供 `search` 引擎：上游三个工具都要求显式传入公司招聘板、店铺 URL 或源 URL，不支持仅凭关键词跨目标检索，适配器不假设存在此类能力。也未声明跨对象 `links`，因为上游未提供可验证的对象间引用。

## 部署与配置

将 `gateway.yaml` 中 `search.sources` 的三个 MCP 源与 `extensions.web-data-f2b130b4.mcp_sources` 合入现有网关配置，并部署 `asg-extension.json` 与 `index.mjs`。三个源均设置 `adapter_only: true`，因为上下游响应并非纯配置可直接映射的公开 URL 搜索。

超时设置为 `300000` 毫秒：上游单次工具调用最长等待 Actor 运行 240 秒，过短的默认超时可能中断仍在执行的采集。

## 凭据要求

- 上游要求每个请求携带 Apify API Token，否则无法调用任何工具：
  `Authorization: Bearer <Apify API Token>`
- `gateway.yaml` 仅使用 `env:APIFY_AUTHORIZATION` 占位，不包含实际凭据。部署时设置环境变量：
  `APIFY_AUTHORIZATION="Bearer <你的 Apify API Token>"`
  注意变量值需要包含 `Bearer ` 前缀。
- 所有数据均需上述凭据；没有无凭据可成功读取的公开示例。示例地址仅表示语法与上游文档中的目标，实际读取仍需有效 Token。
- 上游会在调用者的 Apify 账户中运行 Actor，可能产生费用；上游文档说明每次调用上限为 0.25 美元，另有每次成功工具调用费用。

## 未实测情况

- 本次未使用真实 Apify Token 联网实测，未实际验证三个工具在当前时刻的响应内容与账户权限。
- 上游源码节选未展示 `formatResult` 的完整实现，因此适配器无法确定其文本格式；实现采用兼容策略：优先读取 `structuredContent`，其次解析整体 JSON、代码块 JSON 或逐行 JSON，均无法解析时保留原始文本。真实字段级结构可能在实测后需要进一步细化。
- 示例中的 `greenhouse:stripe`、`lever:netflix`、`ashby:ramp`、`allbirds.com`、`gymshark.com` 来自上游工具说明，`https://hnrss.org/frontpage` 为公开 RSS 地址；均未在本次任务中实测其当时是否仍有数据或是否被上游限制。
- 上游文档标注这些工具为只读；适配器仅调用上述三个读取工具，不调用任何写操作。
