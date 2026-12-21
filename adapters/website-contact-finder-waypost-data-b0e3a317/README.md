# Website Contact Finder（Waypost Data）ASG 适配器

适配器 ID：`website-contact-finder-waypost-data-b0e3a317`。本适配器把 Apify 上的 Waypost Data `Website Contact Finder` 封装成只读业务能力：按公司网站域名查询公开商务联系方式，并以 `company`、`contact`、`email` 三类可寻址对象返回数据。不抓取、不写入，也不暴露上游的批量抓取过程。

## 业务输入

### 搜索

搜索入口为 `gateway.search:website-contact-finder-waypost-data-b0e3a317`，对应 `index.mjs` 中的 `engine`。

- 输入 `query`：一个或多个公司网站域名或网址。查询中必须包含可解析的域名，例如 `waypostdata.com`、`https://www.waypostdata.com/contact`，或 `waypostdata.com, apify.com`。不支持仅用公司名称、行业或人名搜索，因为上游工具只接受网站列表。
- 输入 `options.recallLimit`：最多处理的域名数量，默认 `5`，上限 `10`。多域名查询会按域名分别读取上游，再返回含至少一种联系方式的候选。
- 输入 `options.signal`：在开始调用前和全部调用结束后检查取消状态；已开始的单个上游 HTTP 请求不保证立即中断。
- 输出：每个候选是一行文本和 `company` 引用，例如 `website-contact-finder-waypost-data-b0e3a317@company=waypostdata.com`。文本包含域名、名称（如有）、邮箱/电话/社交数量及最多三个业务邮箱预览。全部候选均来自本次上游实际读取，不伪造引用。

### 对象读取

- `company=<domain>`：读取该网站的完整规范化记录。示例：`website-contact-finder-waypost-data-b0e3a317@company=waypostdata.com`。
- `contact=<domain>`：读取该网站的联系渠道集合。示例：`website-contact-finder-waypost-data-b0e3a317@contact=waypostdata.com`。若上游记录没有任何邮箱、电话或社交链接，则返回 `OBJECT_NOT_FOUND`，不返回空壳。
- `email=<domain>/<url-encoded-email>`：读取该网站记录中精确匹配的一条业务邮箱。示例：`website-contact-finder-waypost-data-b0e3a317@email=waypostdata.com/support%40waypostdata.com`。解析时会解码域名和邮箱，要求邮箱与上游返回的规范化邮箱完全一致；不会以近似邮箱代替。

这三类引用均可冷启动读取：`resolve` 只根据引用里的域名（以及邮箱引用里的邮箱）调用上游，不依赖之前的搜索、工具列表或会话。`domain` 会规范化为小写、去协议、去 `www.`、去路径和端口。

## 业务输出

### `company`

`data` 是对象，至少包含：

- `domain`：规范化域名。
- `website`：规范化或上游返回的网站地址。
- `emails`：公开业务邮箱数组，小写去重。
- `phones`：公开电话数组。
- `socials`：`{platform, url}` 数组。
- `hasContacts`：是否至少有一种联系方式。
- `name`：上游返回公司/网站名称时出现。
- 其余上游原始字段会保留在对象中，便于 Agent 进一步使用；若原始字段与规范化字段同名，以规范化值为准。

当 `hasContacts` 为真时，`links.contact` 指向对应的 `contact` 对象；否则不生成该链接，避免出现不可解析的引用。

### `contact`

`data` 包含 `domain`、`website`、`name`（如有）、`emails`、`phones`、`socials`。`links.company` 指回 `company` 对象。该对象不预取其他网站，也不包含员工个人邮箱。

### `email`

`data` 包含精确匹配的 `email`、所属 `domain`、`website`，有公司名时包含 `companyName`。`links.company` 指回 `company` 对象。

### 搜索错误

搜索失败时返回：

```json
{"ok":false,"latencyMs":1,"error":{"kind":"api","message":"失败原因"}}
```

`resolve` 失败会抛出带 `code` 的错误：未知地址为 `OBJECT_INVALID_REF`，上游记录或邮箱不存在为 `OBJECT_NOT_FOUND`，检测到认证失败为 `OBJECT_AUTH_REQUIRED`，其他上游失败为 `UPSTREAM_ERROR`。上游工具错误、无 JSON 的响应或带错误字段的记录不会被包装成对象数据。

## 上游工具与中间转换

唯一使用的上游原生工具：

- 工具名：`waypost-data--website-contact-finder`
- 传输：Apify 托管的 Streamable HTTP MCP，地址为 `https://mcp.apify.com/?tools=waypost-data/website-contact-finder`
- 调用参数：仅传 `{ "websites": [domain] }`。上游文档中的 `maxPagesPerDomain`、`verifyEmailDomains`、`includeSocials`、`countryHint` 未由本适配器暴露，使用上游默认行为。

中间转换全部在 `index.mjs` 中完成：

1. 从 `ctx.mcp.call` 的返回中优先读取 `structuredContent`；没有有效结构化内容时，解析 `content` 里的 JSON 文本块。非 JSON 文本块会被忽略，最终无 JSON 则报错。
2. 从 MCP 输出容器 `items`、`results`、`rows`、`records`、`datasetItems`、`data`、`output`、`result` 中提取记录数组；也接受直接返回的单条记录。
3. 域名字段兼容 `domain`、`hostname`、`host`、`website`、`websiteUrl`、`url`、`inputUrl`、`startUrl`、`rootUrl`、`finalUrl`、`sourceUrl`。优先选择显式匹配请求域名的记录；若上游只返回一条且没有可识别域名，则将其视为该请求域名的结果。多条且无法精确匹配时返回未找到，不取第一条近似记录。
4. 邮箱、电话、社交链接分别从多组常见上游字段收敛为统一数组，处理字符串、对象和数组嵌套；邮箱去除 `mailto:`、转小写并按邮箱格式验证，电话去除 `tel:` 并要求至少七位数字，社交链接只接受 `http(s)` URL 并按已知平台主机名归类。此步骤是防御性字段归一化。
5. 若记录顶层含 `error`、`errorMessage` 或 `failureReason`，按上游失败处理。对 `email` 引用，读取公司记录后精确匹配邮箱；不匹配则返回未找到。

本适配器没有分页能力：材料未描述该上游工具的分页参数或游标，因此不生成 `next`/`prev` 链接。跨公司比较、筛选、导出等组合分析由 Agent 在读取对象后自行完成，不在适配器中预取。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放在扩展目录中；`entry` 指向同目录的 `index.mjs`。
2. 在网关环境中设置 Apify API 令牌环境变量 `APIFY_TOKEN`。`gateway.yaml` 只通过 `Authorization: "env:APIFY_TOKEN"` 引用它，不写入实际凭据。
3. 加载或重载网关扩展。网关按扩展 ID `website-contact-finder-waypost-data-b0e3a317` 分发引用，并按 `search` 下的私有源 `waypost_website_contact_finder` 调用上游工具。
4. 运行环境需要 Node.js，支持全局 `fetch`（由 MCP 客户端传输使用）和标准 `URL`；本扩展不引入任何 npm 依赖。

## 凭据与费用

- 必须提供有效的 Apify 令牌。上游支持浏览器 OAuth，但本网关的 HTTP 传输通过 `Authorization` 请求头访问，因此实际部署需要 `APIFY_TOKEN`，不能在未配置令牌时直接读取。
- 未提供令牌、令牌无效或 Apify 账户无权限时，上游会失败；适配器只根据错误文本中的常见认证关键字映射为 `OBJECT_AUTH_REQUIRED`，不能替代网关鉴权。
- 上游按结果计费（读取公司联系方式按成功找到联系方式的公司数量计费，具体价格以 Apify 页面为准），调用会产生账户费用；搜索多域名时会按域名分别发起上游调用。没有无凭据即可成功读取的公开示例。

## 未实测情况与注意事项

- 本次编写没有连接真实 Apify 服务，也没有执行 `APIFY_TOKEN` 下的在线读取；所有在线行为均未实测。
- 任务提供的材料包含工具说明、输入参数和远程地址，但没有该工具实际输出的 JSON Schema 或样例。第 2、3、4 步中的容器和字段别名是基于 MCP 常见包装和说明文字做的容错解析，不能保证覆盖上游全部实际字段；若真实字段完全不同，应依据实际响应调整 `EMAIL_KEYS`、`PHONE_KEYS`、`SOCIAL_KEYS`、`ROW_DOMAIN_KEYS` 等常量。
- `company=waypostdata.com`、`contact=waypostdata.com` 与邮箱 `support@waypostdata.com` 的示例来自上游 README 中公开写明的网站和支持邮箱，用于给出真实域名与邮箱格式；但上游工具是否实际在该网站返回这些联系方式未经过在线验证。若上游未返回对应记录或邮箱，读取会按契约返回 `OBJECT_NOT_FOUND`，而不是伪造数据。
- 查询中的域名解析会对域名进行规范化；重定向到其他域名的站点仍以调用者引用中的域名为准。若上游对同一网站返回多条同域名记录，当前选择其中第一条作为该域名的记录，不跨记录合并。
- 搜索只适用于包含域名的查询，不执行通用关键词到域名的消歧；这是上游接口边界，不是搜索失败后的自动降级。
