# apiguru-amazon-data-d20111cd

Apiguru Amazon Data 的 ASG 单源适配器。对外只提供三类业务对象（商品、评论、报价与库存）和一个关键词商品搜索入口；不把上游的批量工具、卖家工具、榜单工具、趋势工具或监控工具逐个暴露为业务能力。

## 业务输入与输出

### 商品 `product`

- 输入引用：`apiguru-amazon-data-d20111cd@product=<geo>:<asin>`，也可省略市场代码，默认 `US`。例如 `apiguru-amazon-data-d20111cd@product=US:B09DJLW458`。
- `geo` 必须是上游支持的 23 个市场代码之一：`US`、`CA`、`DE`、`MX`、`UK`、`FR`、`IT`、`ES`、`AU`、`BR`、`IN`、`JP`、`NL`、`AE`、`PL`、`SA`、`SG`、`SE`、`TR`、`BE`、`IE`、`ZA`、`EG`。
- 输出：`type: "product"`，`data` 为上游 `product_details` 的 `data` 对象（标题、价格、评分、卖点、类目、变体摘要等）。顶层 `links.review` 指向同市场同 ASIN 的评论对象，`links.stock` 指向报价与库存对象，均不预取。

### 评论 `review`

- 输入引用：`apiguru-amazon-data-d20111cd@review=<geo>:<asin>`，规则同上。例如 `apiguru-amazon-data-d20111cd@review=US:B09DJLW458`。
- 输出：`type: "review"`，`data` 为上游 `product_reviews` 的 `data` 对象，包含评分汇总、评分分布、`customers_say`、`review_coverage` 以及商品页可见评论数组 `product_reviews`。评论行没有独立地址，内嵌在该对象的 `data` 中。
- 顶层 `links.product` 和 `links.stock` 分别指向商品对象与报价库存对象。

### 报价与库存 `stock`

- 输入引用：`apiguru-amazon-data-d20111cd@stock=<geo>:<asin>`，规则同上。例如 `apiguru-amazon-data-d20111cd@stock=US:B09DJLW458`。
- 输出：`type: "stock"`，`data` 为上游 `offers_stock` 返回的数据对象，用于读取该 ASIN 的报价、Buy Box 与库存信息。上游响应若使用 `data` 包装则解包，若为数组则放入 `{ results: [...] }` 后返回。
- 顶层 `links.product` 和 `links.review` 分别指向商品对象与评论对象。

### 搜索 `gateway.search:apiguru-amazon-data-d20111cd`

- 输入：关键词 `query`；`options.recallLimit` 为召回数量，默认 10，范围 1–48。
- 输出：`ok: true` 时返回 `results`，每项为 `{ ref, text }`，`ref` 是可直接 `resolve` 的商品引用（美国站），`text` 为单行标题、价格、评分及是否赞助。没有有效 ASIN 的行会被跳过，同一 ASIN 去重。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 调用参数 | 中间转换 |
|---|---|---|---|
| 商品读取 | `product_details` | `{ asin, geo }` | 校验并规范化引用中的市场与 ASIN；读取 `structuredContent` 或首个文本块 JSON；检查 `isError`/`success:false`；解包 `data`；补充 `links`。 |
| 评论读取 | `product_reviews` | `{ asin, geo }` | 同上，并确认返回了评论汇总或评论数组。 |
| 报价库存读取 | `offers_stock` | `{ asins: asin, geo }` | 单个 ASIN 以字符串传入上游的 `asins` 参数；解包 `data`；补充 `links`。 |
| 商品搜索 | `search` | `{ query, geo: "US", limit }` | 将 `options.recallLimit` 转为上游列表工具的 `limit`；读取 `products` 行；过滤无效 ASIN、去重并生成商品引用和单行文本。 |

错误映射：

- 地址格式、未知对象类型或未知市场代码：`OBJECT_INVALID_REF`。
- 上游 404：`OBJECT_NOT_FOUND`。
- 上游 401、402、403 或 x402 PaymentRequired：`OBJECT_AUTH_REQUIRED`。
- 其他上游失败：`OBJECT_UPSTREAM_ERROR`。

只读约束：适配器仅调用 `product_details`、`product_reviews`、`offers_stock`、`search` 四个只读工具；不调用批量、卖家、榜单、趋势、监控、反馈或任何写入工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到 ASG 扩展目录。
2. `gateway.yaml` 的 `search.sources` 为每个原生工具各绑定一个 `mcp` 实例，均设置 `adapter_only: true`，传输方式为远端 Streamable HTTP：`https://mcp.apiguru.app/mcp`。
3. `extensions` 键严格等于 manifest 的 `adapterId`：`apiguru-amazon-data-d20111cd`，其 `mcp_sources` 列出上述四个来源。
4. 运行时只需要 Node.js 执行 `index.mjs`；不需要安装 Python 包或 npm 包。

## 凭据与计费

- 当前 `gateway.yaml` 不发送认证头，走上游无凭据路径。上游说明：无凭据调用每个调用方在 24 小时窗口内有少量免费探测额度，额度耗尽后返回 HTTP 402 / x402 支付挑战；本适配器不实现 x402 支付，遇到 402 会以 `OBJECT_AUTH_REQUIRED` 或搜索 `ok:false` 报错。
- 若已有 Apiguru API Key，可在各远端来源的 `transport` 中增加 `headers: { X-API-KEY: "env:APIGURU_API_KEY" }`（密钥只能使用 `env:NAME` 占位，禁止写入实际值）。也可改用 stdio 方式启动 `npx -y apiguru-mcp@1.1.77` 并通过环境变量传入 `APIGURU_API_KEY`。
- 本包不包含任何实际凭据，也不会替调用方付款或开户。

## 未实测与限制

- 未在本次交付中实际联网调用上游；示例 ASIN `B09DJLW458` 来自上游规范中的 `sample_asin`，但免费探测额度、账号权限和当前市场库存状态需部署后验证。
- 节选材料完整给出了 `product_details`、`product_reviews`、`search` 的输入与输出示例；`offers_stock` 的完整输出示例未在节选中出现，因此 `stock` 的 schema 保持为通用对象，代码只做响应包装解包与空对象校验，不猜测或改写其内部字段。
- 搜索入口固定使用美国站（`geo: "US"`），因为搜索运行时签名只接收 `query` 和通用选项；其他市场请直接使用商品、评论、库存引用读取。
- 评论对象返回商品页可见评论及汇总，不承诺完整历史评论或翻页；上游说明美国站评论正文可能为空，但评分汇总仍会返回。
- 商品与库存记录中的字段可能为 `null`，表示上游页面未展示该字段；适配器不做补值。
