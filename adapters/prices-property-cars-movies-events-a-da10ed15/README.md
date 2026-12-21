# prices-property-cars-movies-events-a-da10ed15

## 上游与地址

- 上游注册项：`io.github.morvanvivien/bibian-market-data`，仓库 `morvanvivien/bibian-data-mcp`，子目录 `servers/market-data`。
- 上游托管：Apify 远程 MCP，Streamable HTTP，地址为  
  `https://mcp.apify.com?tools=bibian/woolworths-products-scraper,bibian/aldi-australia-products-scraper,bibian/preciosclaros-prices-scraper,bibian/casadellibro-books-scraper,bibian/booking-hotels-scraper,bibian/immonot-real-estate-scraper,bibian/studapart-housing-scraper,bibian/autosphere-cars-scraper,bibian/motor-es-cars-scraper,bibian/deautos-cars-scraper,bibian/leboncoin-cars-scraper,bibian/subito-classifieds-scraper,bibian/billetreduc-events-scraper,bibian/allocine-movies-scraper,bibian/e-marchespublics-tenders-scraper,bibian/espn-scores-scraper,bibian/google-trends-scraper`
- 本适配器使用其中 5 个 Actor：AlloCiné 电影、BilletReduc 演出、Woolworths 超市价格、Casa del Libro 图书、Google Trends。
- 对象地址格式：`prices-property-cars-movies-events-a-da10ed15@<类型>=default&i=<序号>`，类型为 `movie`、`event`、`price`、`book`、`trend`。解析时重新调用对应 Actor 的空输入默认任务，取返回列表中的第 `i` 条记录，因此不依赖之前的搜索、工具列表或会话。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 交给 ASG 网关加载。
2. 将 `gateway.yaml` 片段合并到网关配置，确保 `extensions` 下的扩展名与 manifest 的 `id` 一致。
3. 为网关进程设置环境变量 `APIFY_TOKEN`，值为 Apify 账户的 API Token。`gateway.yaml` 只引用 `env:APIFY_TOKEN`，不包含实际凭据。

## 凭据与计费

- Apify 远程 MCP 需要 Apify 账户授权：支持 OAuth 登录，或使用 `Authorization: Bearer <APIFY_TOKEN>`。本适配器使用后者。
- 每次 `resolve` 会启动一次对应 Actor；每次搜索会并行启动电影、演出、图书、价格 4 个 Actor。上游按结果数和启动次数向你的 Apify 账户计费，免费额度有限，调用前请评估成本。
- 源网站页面为公开页面，不需要源站登录；但 Apify MCP 本身需要账户凭据。没有 `APIFY_TOKEN` 时读取会失败，并可能返回 `OBJECT_AUTH_REQUIRED`。

## 搜索能力

- 适配器声明 `provides: ["search"]`，搜索入口为 `gateway.search:prices-property-cars-movies-events-a-da10ed15`。
- 它不是上游原生搜索：实现会读取电影、演出、图书、价格四个默认抓取结果，在本地进行不区分重音和大小写的全词包含筛选，再用 `movie=default&i=N` 等地址返回匹配记录。
- `trend` 未纳入搜索，因为材料没有给出 Google Trends 的搜索词参数 Schema。

## 未实测与已知限制

- 交付时没有可用的 Apify Token，未实际上游调用，因此没有无凭据可验证的公开示例。
- 材料只给出了 Actor 名称和用途，没有给出 MCP 工具名、Actor 输入 Schema 和输出字段 Schema。网关工具名按 Apify 将 `owner/actor` 暴露为 `owner--actor` 的约定填写（如 `bibian--allocine-movies-scraper`），需要在真实环境中核对。
- 适配器对所有 Actor 都只传空输入 `{}`，依赖 Actor 的默认任务配置。材料没有说明 Google Trends 是否可以空输入运行；如果上游要求搜索词，`trend` 对象会读取失败，这是未实现参数化调用的已知限制。
- 上游返回的列表位置决定 `i` 的值。同一默认列表在两次调用之间顺序或内容变化时，旧引用可能指向不同记录或返回 `OBJECT_NOT_FOUND`；引用应在同一次使用期间解析。
- 解析器兼容顶层数组以及 `items`、`datasetItems`、`results`、`records`、`rows` 等常见结果数组位置，也兼容 `data`、`output` 包裹一层；若真实输出使用其他结构，需要按实际 Schema 调整。
- 适配器不调用任何写操作，只调用抓取 Actor 的默认任务；启动 Actor 会在 Apify 侧创建运行记录并计费。
