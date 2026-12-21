# 网站 RAG 与 B2B 联系人线索适配器

适配器 ID：`website-rag-markdown-crawler-contact-7b5d4374`

## 上游

- 上游项目：`willowswt/web-markdown-contacts-mcp`
- 产品名称：Website RAG Markdown Crawler & Contact Finder MCP
- 托管地址：`https://mcp.apify.com/?actors=church_of_loujess/fast-website-content-crawler`
- 使用工具：`find_company_emails_phones_tech`
- 对应 Apify Actor：`church_of_loujess/website-email-phone-finder`

适配器只读调用联系人线索工具，不调用任何写操作。抓取 Markdown 的工具 `crawl_website_to_rag_markdown` 未在本适配器中映射，因为材料只给出了工具输入 Schema，没有给出可用于稳定定位业务对象的输出字段结构。

## 对象与地址

网关会补全适配器前缀，以下为完整引用示例：

- 联系人线索：`website-rag-markdown-crawler-contact-7b5d4374@contact=example.com`
- 企业邮箱：`website-rag-markdown-crawler-contact-7b5d4374@email=example.com/info%40example.com`
- 技术栈条目：`website-rag-markdown-crawler-contact-7b5d4374@model=example.com/Shopify`

`contact` 每次按域名调用 `find_company_emails_phones_tech`，固定请求 5 个页面、校验 MX、识别技术栈，并返回上游原始报告及从报告邮箱字段和技术栈字段中提取的邮箱、技术栈条目。`email` 和 `model` 可通过已知引用冷启动：先按域名重新执行同一上游调用，再在返回结果中查找对应邮箱或技术名称。

关联关系：

- `contact` 的 `links.primaryEmail`、`links.primaryTechnology` 指向首个可定位的邮箱和技术栈条目。
- `email`、`model` 的 `links.contact` 指回所属域名的联系人线索。
- 电话、社交链接、MX 等其他字段保留在 `contact.data.report` 原始记录中，不单独生成无依据的引用。

## 部署与凭据

`gateway.yaml` 使用远端 Streamable HTTP 传输，Authorization 头通过 `env:APIFY_API_TOKEN` 占位。部署时需要提供有效的 Apify API Token，例如在运行环境中设置 `APIFY_API_TOKEN`；仓库和配置中不包含任何实际凭据。

上游没有匿名可执行的公开示例。没有有效 Token 时，上游会返回配置或鉴权错误，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。Apify 免费额度存在预览脱敏限制，脱敏邮箱（含 `***` 等字符）不是合法邮箱地址，因此不会生成 `email` 对象，也不会被计入联系人线索的邮箱列表。

## 未实测情况

- 本适配器未在真实 Apify 账号下执行过端到端实测，也未验证当前托管地址是否同时暴露 `find_company_emails_phones_tech`；若网关只暴露抓取工具，请改用可同时提供两个工具的本地 `npx` 启动方式。
- 材料没有提供上游数据集条目的完整输出 Schema。适配器按文档描述在键名包含 `mail` 的字段中识别邮箱，在键名包含 `tech` 或 `stack` 的字段中识别技术栈；如果上游实际字段命名发生变化，可能无法提取对应对象，但 `contact` 仍会返回上游原始报告。
- `timeout_ms` 设为 120 秒以容纳远端网页抓取和 MX 校验；实际耗时未实测。
- 本适配器不提供搜索能力，因为上游工具只接受网站或域名列表，不接受关键词查询。
