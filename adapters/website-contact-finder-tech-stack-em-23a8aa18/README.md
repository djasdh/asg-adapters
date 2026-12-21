# website-contact-finder-tech-stack-em-23a8aa18

## 1. 身份与能力边界

- 适配器 ID：`website-contact-finder-tech-stack-em-23a8aa18`，与上游平台身份 `io.github.Cetus-Lab/website-contact-techstack-mcp` 分开。
- 上游是托管在 Apify 上的远程 Streamable-HTTP MCP 服务；本适配器只通过 `ctx.mcp.call` 只读调用以下两个原生工具：
  - `analyze_websites_contacts_and_techstack`
  - `verify_emails_and_domain_dns`
- 不提供搜索能力：`provides` 为空数组，`index.mjs` 不导出 `engine`。上游文档没有关键词、目录或候选检索接口，只有按网站或按邮箱的分析/校验入口，因此不把分析工具包装成搜索。
- 不提供集合分页：一次读取只对应一个公司、一个联系人邮箱或一个邮箱校验记录。
- 已知地址可直接冷启动读取，不依赖之前的读取结果、会话或工具列表。

## 2. 业务输入与输出

### 2.1 `company`

- 输入地址：`website-contact-finder-tech-stack-em-23a8aa18@company=<domain>`
- 示例：`website-contact-finder-tech-stack-em-23a8aa18@company=velasca.com`
- 上游工具：`analyze_websites_contacts_and_techstack`
- 中间转换：
  1. 校验并规范化域名：转小写，去掉开头的 `www.`。
  2. 以最小参数 `{"websites":["https://<domain>"]}` 调用上游，使用上游默认的抓取、技术栈检测与邮箱 DNS 校验选项。
  3. 从 `structuredContent` 或文本内容中的 JSON 取记录；若返回多条，则按 `domain` 或 `inputTarget` 匹配目标域名；返回空则报错。
- 输出：`{ type: "company", data }`。`data` 是上游单条网站分析记录，保留全部原始字段，典型字段包括：
  - 网站标识：`domain`、`inputTarget`、`finalUrl`、`companyTitle`、`httpStatus`
  - 联系方式：`emails`、`verifiedEmails`、`phones`、`vatNumber`、`linkedinUrl`、`instagramUrl`
  - 技术栈与销售信号：`technologies`、`techCategories`、`isEcommerce`、`hasMetaPixel`、`hasGoogleAdsOrGtm`、`hasLiveChat`
  - 邮箱 DNS：`emailProvider`、`deliverabilityStatus`、`hasMx`、`mxRecords`、`hasSpf`、`hasDmarc`、`dmarcPolicy`
  - 元数据：`pagesScanned`、`scrapedAtUnix`

### 2.2 `contact`

- 输入地址：`website-contact-finder-tech-stack-em-23a8aa18@contact=<domain>/<email>`
- 示例：`website-contact-finder-tech-stack-em-23a8aa18@contact=velasca.com/hello@velasca.com`
- 上游工具：`analyze_websites_contacts_and_techstack`
- 中间转换：
  1. 拆分并校验 `<domain>` 与 `<email>`，邮箱转小写；联系人是“公司网站分析结果中公开的一个邮箱”，不是上游独立资源。
  2. 与 `company` 相同，读取 `<domain>` 的网站分析记录。
  3. 合并 `emails` 与 `verifiedEmails[].email`，必须能匹配到指定邮箱；匹配不到则报 `OBJECT_NOT_FOUND`，不会猜测近似邮箱或取第一条。
  4. 若邮箱存在，组装联系人对象：`domain`、`companyTitle`、`email`、对应的 `verifiedEmails` 条目（没有则为 `null`）、公司电话、VAT、LinkedIn、Instagram、来源 URL。
- 输出：`{ type: "contact", data, links: { company: { ref, text, version? } } }`。
  - `links.company` 指向同一域名的 `company` 对象，便于 Agent 回到完整公司记录。
  - `version` 在上游返回 `scrapedAtUnix` 时写入该时间戳字符串。
  - 不预取其他联系人、邮箱校验或关联公司站外数据。

### 2.3 `email`

- 输入地址：`website-contact-finder-tech-stack-em-23a8aa18@email=<email>`
- 示例：`website-contact-finder-tech-stack-em-23a8aa18@email=hello@velasca.com`
- 上游工具：`verify_emails_and_domain_dns`
- 中间转换：
  1. 校验邮箱并转小写。
  2. 以最小参数 `{"emails":["<email>"]}` 调用上游。
  3. 从返回记录中查找 `email` 字段与目标一致的条目；找不到则报 `OBJECT_NOT_FOUND`。
- 输出：`{ type: "email", data }`。`data` 是上游单条邮箱校验记录，保留全部原始字段；根据上游文档与样例，可能包含 `email`、`deliverabilityStatus`、`isRoleBased`、`isFreeWebmail`、`isDisposable`、`emailProvider`、`hasMx`、`mxRecords`、`hasSpf`、`hasDmarc`、`dmarcPolicy` 等。

## 3. 地址规范化与错误

- 公司域名会去掉开头的 `www.`；邮箱会转为小写后再匹配与生成链接。
- 地址格式错误：抛出带 `code: "OBJECT_INVALID_REF"` 的错误。
- 上游无对应记录：抛出带 `code: "OBJECT_NOT_FOUND"` 的错误。
- 上游返回鉴权、令牌、401/403 类错误：抛出带 `code: "OBJECT_AUTH_REQUIRED"` 的错误。
- 上游网络错误、工具 `isError`、非 JSON 响应或响应结构不符：抛出带 `code: "OBJECT_UPSTREAM_ERROR"` 的错误。
- 上游 MCP 结果优先读取 `structuredContent`，否则读取 `content` 中文本并解析 JSON；支持 JSON 文本与 Markdown JSON 代码块。

## 4. 网关部署

`gateway.yaml` 为两个原生工具分别建立私有 `adapter_only` 绑定，均归入扩展键 `website-contact-finder-tech-stack-em-23a8aa18`：

- `wcf_analyze_websites` → `analyze_websites_contacts_and_techstack`
- `wcf_verify_emails` → `verify_emails_and_domain_dns`

传输配置：

- 类型：`http`
- URL：`https://cetus--website-contact-techstack-email-verifier.apify.actor/mcp`
- 请求头：`Authorization: env:APIFY_TOKEN`
- 超时：每个调用 `60000` 毫秒

部署时在网关运行环境中注入 `APIFY_TOKEN`。该环境变量的值必须是完整请求头值，例如：

```text
Bearer apify_api_<你的令牌>
```

不要只填裸令牌，也不要把真实令牌写入仓库或 README。

## 5. 凭据与上游条件

- 任务给出的 MCP Registry 元数据把该远程端点标为需要 Apify API Bearer Token；因此本适配器按“需要凭据”实现，没有无凭据示例。
- 上游项目 README 还列出另一个 Worker 端点和“可匿名试用”的说法，但本包遵循任务给定的注册表端点与鉴权要求，不依赖匿名访问。
- 上游按使用量计费，并可能消耗 Apify 账户的免费额度或付费额度；具体价格、额度和可用性以上游当前政策为准。
- 凭据缺失或失效时，读取会以 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR` 失败，不会返回空壳对象或伪造数据。

## 6. 未实测情况与限制

- 本包未使用真实 Apify 凭据对远程端点执行端到端调用，因此所有示例地址仅用于说明地址格式和文档样例中的目标；不能视为已验证当前一定返回指定记录。
- 任务材料给出了两个 MCP 工具名、Actor 输入字段表、输出样例和注册表元数据，但没有给出 `tools/list` 的完整 JSON Schema。实现按公开文档中的输入字段构造最小参数 `websites` 与 `emails`，并按标准 MCP `CallToolResult` 形态解析。如果实际 MCP 包装层要求额外必填参数或使用不同字段名，需要在拿到真实 `tools/list` 后调整。
- 上游返回的网站分析记录、邮箱校验记录包含字段可能随版本变化；`company` 与 `email` 保留上游原始对象且 Schema 允许额外字段，`contact` 只暴露 README 中说明的稳定子集。
- 联系人地址依赖当前网站分析结果中仍能发现该邮箱；上游以后改版或网站下线时，旧的 `contact` 地址可能按当前数据返回 `OBJECT_NOT_FOUND`。
- 本适配器不负责站外社交主页抓取、额外 DNS 查询、批量分析、跨公司合并或导出；这些组合操作由 Agent 在读取原子对象后自行完成。
