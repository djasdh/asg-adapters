# PublicRows Web Tools 适配器

## 上游

- 上游名称：PublicRows Web Tools（`registry:com.publicrows/web-tools`）
- 提供方：PublicRows，托管在 Apify MCP
- 地址：`https://mcp.apify.com/?tools=publicrows/web-search-api,publicrows/document-to-data,publicrows/website-contact-details,publicrows/domain-dns-whois,publicrows/google-maps-business-leads`
- 传输方式：Streamable HTTP
- 本适配器使用其中四个原生工具：`web-search-api`、`document-to-data`、`website-contact-details`、`google-maps-business-leads`。`domain-dns-whois` 保留在上游地址中，但未映射为对象。

## 凭据要求

- 所有已适配工具都需要 Apify 鉴权，上游地址本身没有无凭据可成功的公开调用。
- 在 ASG 网关进程环境中设置 `APIFY_AUTHORIZATION`，其值必须是完整的 `Bearer <Apify API token>`，包含 `Bearer` 前缀和空格。
- Apify token 在 Apify Console 的 API 与集成设置中获取；支持 MCP OAuth 的客户端可以直接登录 Apify，但本网关配置使用请求头 token。
- 工具按上游规则计费，费用计入你的 Apify 账户。用户应自行确认价格、配额和免费额度。
- 不要把真实 token 写入仓库、manifest、README 或 gateway 配置；仓库中只出现 `env:APIFY_AUTHORIZATION` 占位符。

## 部署

1. 将 `asg-extension.json` 中的扩展部署为 ASG 扩展，入口为同目录的 `index.mjs`。
2. 将 `gateway.yaml` 片段合并进网关配置，扩展键为 `publicrows-web-3275c17a`。
3. 四个上游工具分别绑定到 `publicrows_web_search`、`publicrows_document_to_data`、`publicrows_website_contacts`、`publicrows_google_maps_leads`，都是 `adapter_only`，不会直接暴露给终端用户。
4. 配置环境变量 `APIFY_AUTHORIZATION` 后启动或重载网关。

## 对象与地址

- `search-result=q=<查询>&u=<结果URL>`：网页搜索结果。解析时重新调用 `web-search-api`，在返回结果中按规范化 URL 匹配。
- `pdf=u=<文档URL>&f=<字段1|字段2>`：PDF/扫描件提取结果。`f` 可省略；解析时调用 `document-to-data`。
- `contact=u=<网站URL>`：网站联系方式。解析时调用 `website-contact-details`。
- `map=q=<查询>&k=<地点ID或名称|地址>`：Google Maps 商家线索。解析时调用 `google-maps-business-leads`，按上游返回的 place ID、名称或“名称|地址”匹配。

所有引用都可以冷启动解析，不依赖之前的搜索会话。引用本身携带查询和 URL/商家定位键，不携带上游生成的伪造 ID。

## 搜索

`provides` 包含 `search`，搜索入口为 `gateway.search:publicrows-web-3275c17a`。搜索调用 `web-search-api`，返回 `search-result` 引用和单行标题/摘要。结果数量受 `options.recallLimit` 限制，但上游默认返回量可能更少。

## 未实测说明

本适配器没有可用的 Apify 凭据，未对真实上游执行任何调用。以下内容尚未实测，需要在真实环境中校验：

- `web-search-api`、`document-to-data`、`website-contact-details`、`google-maps-business-leads` 的实际输入字段和返回 JSON 结构。
- 任务节选未提供这些 Actor 的完整输入 Schema；代码优先使用最贴近 README 描述的字段，并仅在明确的输入校验错误时尝试少量参数别名，不会对已受理或已计费的调用重试。
- `examples` 中的查询和 URL 只用于展示可解析的地址格式，不保证当前上游一定返回对应结果。
- 地图定位键依赖上游返回的名称、地址或 place ID；如果上游地址格式变化，旧引用可能无法匹配。
- 搜索、PDF、联系方式和地图引用的真实延迟、超时和计费行为未验证。
