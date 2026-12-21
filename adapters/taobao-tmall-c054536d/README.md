# 淘宝 / 天猫商品适配器

## 上游与身份

- 适配器 ID：`taobao-tmall-c054536d`
- 上游 MCP：`io.github.zen-studio-labs/taobao-tmall-mcp`（文档仓库 `zen-studio-labs/taobao-tmall-mcp`，版本 `0.1.0`）
- 业务平台：淘宝（`taobao`）、天猫（`tmall`）
- 托管与数据执行：Apify MCP，底层调用 Zen Studio 的淘宝搜索、商品详情等 Actor

平台名称、适配器 ID 和上游仓库身份分别维护，互不替代。

## 地址与配置

- 远端 MCP 地址：`https://mcp.apify.com/?tools=fetch-actor-details,get-actor-run,get-dataset-items,zen-studio/taobao-search-scraper,zen-studio/taobao-detail-scraper,zen-studio/taobao-seller-products-scraper`
- 传输方式：Streamable HTTP
- 网关配置：`gateway.yaml`
- 代码入口：`index.mjs`
- 对象引用示例：`taobao-tmall-c054536d@product=tmall:123456789012`

部署时把 `gateway.yaml` 合并到 ASG 网关配置，并在网关环境中设置 `APIFY_TOKEN`。该变量的值应包含 Bearer 前缀和 Apify API Token，例如 `Bearer <你的 Apify API Token>`。不得把真实 Token 写入配置或仓库。

## 凭据要求

- 需要 Apify 账号，并在网关环境提供 `APIFY_TOKEN`。
- 上游说明支持 Apify OAuth 登录；本适配器使用静态 HTTP Header，因此采用 API Token 方式。
- 不需要淘宝或天猫账号、Cookie、扫码登录、淘宝联盟 PID 或开放平台密钥。
- 上游为只读工具；本适配器只调用搜索和商品详情，不执行写入或下单操作。

## 能力与对象

- 搜索：按关键词调用 `zen-studio/taobao-search-scraper`，返回商品标题、价格、店铺、销量摘要及可解析的 `product` 引用。
- 商品对象：`product=<taobao|tmall>:<商品ID>`，按商品 URL 冷启动读取淘宝或天猫商品详情。详情请求会要求上游附带买家评价；评价作为商品详情数据的一部分返回。
- 本次未单独声明 `review` 对象：节选未提供独立按评价 ID 读取评价的上游工具或参数，强行生成评价引用会依赖不稳定字段。需要评价时请读取对应的 `product` 对象。
- 数字商品 ID 用 `taobao:` 或 `tmall:` 前缀区分平台；无前缀时按淘宝处理。搜索结果的引用会保留实际平台。

## 未实测情况

本次交付未使用真实 Apify Token 联网实测。网关中的上游工具名按 Apify MCP 动态 Actor 工具的规范化形式配置，详情请求使用 `url` 与 `includeReviews` 参数。由于任务材料只节选了上游 README 的前半部分，未包含完整工具参数 Schema 和真实响应样例，实际部署前应使用有效 Token 核对搜索与详情 Actor 的输入字段、返回包装结构及商品 ID 提取结果；若上游工具名或参数 Schema 有变化，需要相应调整 `gateway.yaml` 和 `index.mjs`。
