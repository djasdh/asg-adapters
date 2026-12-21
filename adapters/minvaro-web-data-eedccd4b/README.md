# minvaro-web-data-eedccd4b

Minvaro Web Data Tools 的 ASG 单源适配器。适配器身份为 `minvaro-web-data-eedccd4b`，上游平台是托管在 Apify 的 MCP 服务 `https://mcp.apify.com/`，两者分开标识。

本包只提供三个业务对象读取能力，不把上游七个 Actor 工具逐个照搬：

- `contact`：读取指定公司域名的公开联系信息、社交链接与网站技术栈。
- `price`：读取指定 Shopify 店铺的一页商品变体价格快照。
- `review`：读取指定 App Store 应用的评论摘录与洞察报告。

上游所有工具都是按种子输入同步运行 Actor 并返回数据集行，没有可查证的全局搜索索引，因此不声明 `provides:["search"]`，也不提供搜索提示词候选。

## 业务输入

### contact

地址格式：

```text
minvaro-web-data-eedccd4b@contact=<domain>
```

`<domain>` 为域名，例如 `apify.com`。适配器会校验域名格式并传给上游。

### price

地址格式：

```text
minvaro-web-data-eedccd4b@price=store=<domain>
```

`<domain>` 为 Shopify 店铺域名，例如 `allbirds.com`。一次读取返回该店铺的一页变体价格行；不按每个商品拆成独立地址，因为文档没有给出可冷启动定位单个商品的稳定标识。

### review

地址格式：

```text
minvaro-web-data-eedccd4b@review=app=<appIdOrUrl>
```

`<appIdOrUrl>` 可以是 App Store 数字应用 ID（例如 `1232780281`），也可以是经过 URL 编码的 App Store 应用链接。评论行和洞察报告内嵌在返回对象的 `data` 中，因为文档没有给出仅凭评论 ID 冷启动读取单条评论的上游参数。

## 输出

`resolve` 返回 ASG 对象。

### contact 输出

`{ type: "contact", data }`。`data` 是上游 Website Contact & Tech Stack Enrichment 的原始结果行，常见字段包括 `status`、`companyName`、`primaryEmail`、`emails`、`phones`、`linkedin`、`techStack`、`contactPage`、`inputId`。上游自 2026-12-18 起只在找到公开联系信息时返回行，因此无行时返回 `OBJECT_NOT_FOUND`。

### price 输出

`{ type: "price", data: { store, prices } }`。`store` 为请求的店铺域名；`prices` 是上游 Shopify Product & Price Monitor 在 `outputLevel: "variant"` 下返回的变体行数组，原始字段透传，常见字段包括 `store`、`productTitle`、`variantTitle`、`sku`、`price`、`minPrice`、`previousPrice`、`priceChangePercent`、`compareAtPrice`、`discountPercent`、`available`、`changeType`、`url`。本适配器不启用监控模式，每次读取都是当前快照的一页。

### review 输出

`{ type: "review", data: { app, reviews, insightReport } }`。`reviews` 为评论行数组，原始字段透传，常见字段包括 `appId`、`appName`、`country`、`rating`、`title`、`text`、`appVersion`、`date`、`userName`、`reviewId`；`insightReport` 为 `type: "insight-report"` 的汇总行，上游未返回时为 `null`。

## 上游工具与必要中间转换

| 业务对象 | 上游工具 | 调用参数 | 中间转换 |
| --- | --- | --- | --- |
| `contact` | `minvaro--website-contact-enrichment` | `{ domains: [domain], maxPagesPerDomain: 5, detectTechStack: true, respectRobotsTxt: true }` | 校验并解析 `contact=<domain>` 地址；取返回的第一条对象行作为 `data`；无行则抛 `OBJECT_NOT_FOUND`。 |
| `price` | `minvaro--shopify-price-monitor` | `{ stores: [store], maxProductsPerStore: 20, outputLevel: "variant" }` | 校验并解析 `price=store=<domain>` 地址；筛出价格或商品标题相关行，内嵌到 `data.prices`。 |
| `review` | `minvaro--app-store-review-insights` | `{ apps: [app], outputReviews: true, insightReport: true, maxReviewsPerCountry: 100 }` | 解析 `review=app=<idOrUrl>` 地址并解码 URL；区分 `review` 行与 `insight-report` 行，内嵌到 `data`。 |

上游 MCP Actor 工具可能直接返回数据集行，也可能返回运行信息中的数据集 ID。`index.mjs` 先解析 `structuredContent` 或文本内容中的 JSON：若已是数组或含 `items` 数组则直接作为行；若含 `datasetId`、`defaultDatasetId` 或 `dataset.id`，则只读调用 `get-dataset-items` 读取对应数据集。该转换只用于完成同一次业务读取，不向调用者暴露内部 ID。

错误处理：

- 地址无法解析：抛 `OBJECT_INVALID_REF`。
- 上游返回鉴权失败：抛 `OBJECT_AUTH_REQUIRED`。
- 上游返回工具错误：抛 `UPSTREAM_ERROR`。
- 上游无结果：抛 `OBJECT_NOT_FOUND`。
- 上游响应既无行也无数据集 ID：抛 `UPSTREAM_INVALID_RESPONSE`。

## 网关与部署

`gateway.yaml` 片段在 `search.sources` 中为每个原生 MCP 工具单独建立一个 `adapter_only` 实例，并全部列入 `extensions.minvaro-web-data-eedccd4b.mcp_sources`：

- `minvaro_contact_enrichment` → `minvaro--website-contact-enrichment`
- `minvaro_shopify_price_monitor` → `minvaro--shopify-price-monitor`
- `minvaro_app_store_review_insights` → `minvaro--app-store-review-insights`
- `minvaro_dataset_items` → `get-dataset-items`

远端传输均为 Streamable HTTP。三个 Actor 工具的 `timeout_ms` 为 300000，因为文档说明 Actor 运行可能需要数分钟；数据集读取为 60000。将本包四个文件按 ASG 0.6.2 目录结构部署，并把 `gateway.yaml` 片段合并到网关配置即可；`index.mjs` 不引入第三方依赖。

## 凭据要求

上游 MCP 服务要求 Apify API Token，文档给出的请求头形式为 `Authorization: Bearer <APIFY_TOKEN>`。调用会在调用者自己的 Apify 账户上运行 Actor，并按各 Actor 的计费规则收费；可设置预算上限，但本适配器的固定业务读取不暴露计费参数。

本包不包含任何实际凭据。`gateway.yaml` 只使用 `env:APIFY_TOKEN` 占位。由于网关会把环境变量值原样放入 `Authorization` 头，请把环境变量 `APIFY_TOKEN` 设置为完整的请求头值，例如 `Bearer <你的 Apify API Token>`，不要把真实令牌写入仓库或日志。没有有效 Apify Token 时，所有对象读取都会鉴权失败；不存在无凭据即可成功读取的已证实例。

## 未实测情况

以下内容基于任务提供的文档与 Schema 编写，未在真实 Apify 账户和真实 ASG 网关中联网实测：

- `mcp.apify.com` 对 `?tools=minvaro/...` 实际暴露的工具名是否严格为 `minvaro--website-contact-enrichment`、`minvaro--shopify-price-monitor`、`minvaro--app-store-review-insights`。
- Actor 工具是否直接返回数据集行，还是只返回运行/数据集信息后由 `get-dataset-items` 读取；两种响应形态均已兼容解析，但实际结构未验证。
- `get-dataset-items` 的准确参数结构、分页行为，以及仅访问 `https://mcp.apify.com/` 时该工具是否默认可用。
- `price` 使用 `outputLevel: "variant"` 与 `maxProductsPerStore: 20` 时的实际字段和单页大小。
- `review` 省略 `countries` 时的默认国家集合，以及 `maxReviewsPerCountry: 100` 下实际返回条数。
- 上游超时 300000 毫秒在具体网关部署中的端到端耗时与取消行为。
