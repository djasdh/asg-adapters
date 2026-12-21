# CleanScrape Google Data 适配器

## 上游与地址

- 适配器 ID：`cleanscrape-google-data-1a662aad`
- 上游项目：CleanScrape MCP servers（`servers/google`），运行在 Apify 托管 MCP 服务上
- 上游地址：`https://mcp.apify.com/`，通过查询参数 `tools=` 加载 CleanScrape 的 Google Actors
- 平台身份（Apify、Google）仅用于说明数据来源，不属于适配器 ID 或对象地址命名空间

实现只读调用以下三个上游工具，不调用搜索工具、写操作或 Apify Actor 管理接口：

| 对象 | 上游 Actor 工具 | 用途 |
| --- | --- | --- |
| `flight` | `cleanscrape--google-flights-scraper` | 按出发地、目的地和出发日期读取航班报价 |
| `news` | `cleanscrape--google-news-scraper` | 按关键词读取 Google News 结果 |
| `trend` | `cleanscrape--google-trends-trending-now` | 读取指定国家或地区的实时热门搜索 |

## 对象地址

- 航班：`cleanscrape-google-data-1a662aad@flight?from=HEL&to=NRT&date=2027-03-15&i=0`
- 新闻：`cleanscrape-google-data-1a662aad@news?q=climate%20summit&i=0`
- 热门搜索：`cleanscrape-google-data-1a662aad@trend?geo=DE&i=0`

`i` 是从 0 开始的结果序号。读取时适配器会重新执行相应的上游查询并取回第 `i` 条记录，因此这些引用可以冷启动解析，不依赖先前的搜索或工具列表。返回的 `data` 是上游原始记录，适配器不虚构字段或 ID。

搜索入口 `gateway.search:cleanscrape-google-data-1a662aad` 只执行 Google News 关键词搜索，返回的引用可直接用于 `resolve`。未提供航班或趋势的自然语言搜索，因为节选没有给出足够的查询语法与字段定义。

## 部署

`gateway.yaml` 为三个上游工具分别绑定独立 MCP 源，并把三个源加入适配器扩展。上游为远端 Streamable HTTP MCP，无需本地安装。

部署时设置环境变量 `APIFY_API_TOKEN` 为 Apify API Token；`gateway.yaml` 中只保存 `env:APIFY_API_TOKEN` 占位，不包含实际凭据。

## 凭据要求

Apify 托管 MCP 需要身份验证：

- 支持 OAuth 的 MCP 客户端可通过 Apify 登录完成授权；
- 非 OAuth 客户端需要请求头 `Authorization: Bearer <Apify API Token>`。

本适配器通过网关访问，配置采用后者，因此必须提供 `APIFY_API_TOKEN`。没有已验证的匿名读取路径。工具按结果计费，可能消耗 Apify 账户额度或免费计划额度。

## 未实测情况

以下内容仅根据任务给出的 README、MCP Registry 元数据和工具简介编写，未连接真实 Apify 服务实测：

- 工具名按 Apify MCP 的 `<owner>--<actor>` 形式写成，未通过真实 `tools/list` 核验；
- 上游输入字段按简介推断为 `origin`、`destination`、`departureDate`、`maxItems`（航班），`query`、`maxItems`（新闻），`geo`、`maxItems`（热门搜索）；真实 Actor 输入 Schema 未提供，字段名或限制可能不同；
- 输出解析兼容 `structuredContent` 或文本 JSON，并识别数组以及 `items`、`results`、`datasetItems` 等列表包装；真实响应结构未提供，若不匹配会返回 `UPSTREAM_ERROR`，不会伪造数据；
- 上游结果顺序变化会导致同一序号指向不同记录；适配器不会缓存或生成稳定业务 ID；
- 未实现 Google Trends 关键词兴趣随时间变化的查询，因为缺少该 Actor 的输入输出 Schema；
- 未实现机票、酒店、购物等节选之外的 CleanScrape Actors。
