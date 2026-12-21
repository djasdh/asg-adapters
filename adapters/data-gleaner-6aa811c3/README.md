# Data Gleaner 适配器（data-gleaner-6aa811c3）

本扩展包把 Data Gleaner 的远程 MCP 工具收敛为三类只读业务能力：按公司名称搜索官网域名候选、按域名读取公司资料、按域名读取网站联系方式汇总或指定公开邮箱。对象读取不依赖之前的搜索、工具列表或会话状态，已知地址可直接冷启动调用。

## 一、业务输入与输出

### 1. 搜索

- 引擎：`gateway.search:data-gleaner-6aa811c3`
- 输入：自然语言公司名称查询词，例如 `Apify`；`options.recallLimit` 控制候选上限，默认 10，最大 20。
- 输出：`{ ok, latencyMs, results }`，每条候选为 `{ ref, text }`，`ref` 形如 `data-gleaner-6aa811c3@company=apify.com`，可直接交给 `resolve`。
- 失败：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`，不把工具错误当成候选数据。
- 边界：返回的是上游匹配到的官网域名候选，不在本适配器内继续读取每家公司详情，也不合并多个 Actor 的结果。

### 2. 公司对象 `company`

- 地址：`data-gleaner-6aa811c3@company=<domain>`
- 输入：不带协议、不带 `www` 的官网域名。
- 输出：`{ type:'company', data, links }`。`data` 为上游公司资料记录展开，并补上规范化后的 `domain`；`links.contact` 指向同一域名的联系方式汇总。
- 未找到：抛出 `OBJECT_NOT_FOUND`。
- 示例：`data-gleaner-6aa811c3@company=apify.com`。

### 3. 联系方式汇总对象 `contact`

- 地址：`data-gleaner-6aa811c3@contact=<domain>`
- 输入：公司官网域名。
- 输出：`{ type:'contact', data, links }`。`data` 同时保留上游原始字段并附加规范化 `domain` 与从原始记录中提取、去重后的 `emails`；`links.company` 指向公司资料。
- 未找到：抛出 `OBJECT_NOT_FOUND`。
- 示例：`data-gleaner-6aa811c3@contact=apify.com`。
- 这是“某公司官网的联系方式汇总”，不是按人名定位的团队通讯录；团队人物工具未纳入本适配器。

### 4. 邮箱对象 `email`

- 地址：`data-gleaner-6aa811c3@email=<domain>/<url-encoded-email>`
- 输入：域名与经过 URL 编码的邮箱；解析时解码并转小写。
- 输出：`{ type:'email', data, links }`。`data` 包含 `domain`、`email` 和发现该邮箱的原始网站联系方式记录 `raw`；`links` 指向公司资料和联系方式汇总。
- 只有该域名的网站联系方式记录中确实出现该邮箱时才返回；否则抛出 `OBJECT_NOT_FOUND`。
- 示例：`data-gleaner-6aa811c3@email=apify.com/support%40apify.com`。

## 二、上游工具与中间转换

| 业务能力 | 上游工具 | 调用参数 | 中间转换 |
| --- | --- | --- | --- |
| 搜索官网域名 | `datagleaner--company-domain-finder` | `{ companyName: query }` | 从 `structuredContent` 或文本 JSON 中取出记录行；从 `domain/companyDomain/website/websiteUrl/url/officialWebsite/homepage` 等字段规范化域名；只保留与查询词至少一个词元匹配的记录，按域名去重并截断到召回上限。 |
| 读取公司资料 | `datagleaner--company-enrichment-by-domain` | `{ domains: [domain] }` | 规范化域名；在返回行中选取与目标域名一致的行；单行返回时允许直接使用该行；展开原始字段并补 `domain`。 |
| 读取联系方式汇总 | `datagleaner--website-contact-details-scraper` | `{ websites: ["https://" + domain] }` | 规范化域名；在返回行中选取与目标域名一致的行；从整行字符串递归抽取邮箱，统一小写并去重。 |
| 读取指定邮箱 | 同 `datagleaner--website-contact-details-scraper` | 同上 | 先得到该域名的联系方式行，再在抽取出的邮箱集合中精确匹配目标邮箱，不猜测、不把近似地址当成目标。 |

补充说明：

- 响应解析兼容 MCP 的 `structuredContent` 与 `content[].text` JSON 两种承载方式；支持数组、`items`、`results`、`records`、`data` 包装。
- 上游明确标注每个 Actor 无输入也可运行并返回最多五条内置示例，但本适配器的业务输入仍按 Actor 说明中的 `domain`、`website`、`company name` 语义传递。
- 公开仓库材料没有附任何 Actor 的完整 `inputSchema` 或输出字段清单，因此上述请求字段名和返回字段名尚未用线上 `tools/list` 对照确认。部署前必须先核对线上 Schema；若字段名不同，应只修改 `index.mjs` 的调用参数与字段提取列表，不要把不匹配的响应包装成成功对象。
- 公司资料读取依赖公司富化 Actor；联系方式读取依赖网站联系方式 Actor；二者都按需调用，不在搜索时预取关联对象。

## 三、部署与凭据要求

1. 将四个文件放入扩展包目录，保留 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 的相对位置。
2. 网关的 `extensions` 键严格为 `data-gleaner-6aa811c3`，其 `mcp_sources` 与 `search.sources` 中的三个私有绑定一一对应；每个原生工具单独绑定一个实例，并设置 `adapter_only: true`。
3. 上游是固定远程 Streamable HTTP 地址 `https://mcp.apify.com/`，已通过查询参数限定 Data Gleaner 的六个 Actor；本适配器只使用其中三个工具。
4. 本适配器需要 Apify 身份。静态网关配置使用请求头占位 `Authorization: "env:APIFY_TOKEN"`，因此部署环境必须提供 `APIFY_TOKEN`，其值应为完整的 `Bearer <Apify API token>`（令牌来自 `console.apify.com/settings/integrations`），不要把真实令牌写进 YAML 或 README。
5. 上游支持交互式 OAuth，但本网关片段采用静态请求头，不实现 OAuth 登录流程；没有有效令牌时上游返回 HTTP 401，适配器会将其映射为 `OBJECT_AUTH_REQUIRED` 或搜索失败。
6. 没有可用的无凭据读取示例：所有 Actor 调用都需要 Apify 身份，且按返回结果向调用者的 Apify 账户计费。免费的月度额度可能足以做首次验证，但不能假定生产调用免费。
7. 三个绑定均设置为 `timeout_ms: 180000`，因为 Actor 抓取网页可能明显慢于普通 CRUD 工具；可按实际网关限制调整。

## 四、未实测情况

- 本次交付未连接线上 Data Gleaner MCP，也未使用任何 Apify 令牌，因此没有完成端到端实测。
- 未验证线上工具输入字段是否确为 `companyName`、`domains`、`websites`，也未验证 Actor 输出是否包含上述域名键或邮箱字段。仓库材料只给出了工具名称、用途和计费说明，没有给出完整参数 Schema。
- 三个对象示例使用 `apify.com` 及 `support@apify.com` 作为真实可读性假设；未实测该域名在公司富化 Actor、网站联系方式 Actor 中一定返回对应记录。若线上结果不包含该域名或该邮箱，示例会得到 `OBJECT_NOT_FOUND`，部署前应以一次真实无输入或小样本调用核对并替换为实际可返回的示例。
- 未实测 Apify 对单次 MCP 调用的超时上限、返回包装格式和错误文本；代码已对常见的 MCP 错误、文本 JSON、非 JSON 响应和未找到记录分别报错。
- 搜索仅在本地对上游返回行做轻量词元过滤和域名去重，不保证上游域名发现 Actor 的召回质量，也不对匹配结果做额外排序。
