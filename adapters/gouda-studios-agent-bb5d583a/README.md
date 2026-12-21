# gouda-studios-agent-bb5d583a

Gouda Studios Agent Tools 的 ASG 单源只读对象适配器。对外只暴露四个业务对象：`contact`、`review`、`transcript`、`trend`。每次 `resolve` 直接冷启动读取上游，不依赖之前的搜索、工具列表、会话或对话；不做跨对象预取，也不对外照搬上游全部工具。

## 业务对象与输入输出

### contact

- 业务输入：网站域名或完整 URL，放在 `contact=` 后面，可 URL 编码。
- 地址示例：`gouda-studios-agent-bb5d583a@contact=https%3A%2F%2Fwww.apple.com`
- 业务输出：`type: "contact"`，`data` 为上游该网站的汇总记录，包含 `domain`、`status`、`siteName`、`finalUrl`、`primaryEmail`、`primaryPhone`、`emails`、`phones`、`emailDetails`、`phoneDetails`、`addresses`、`pagesScanned`、`scannedUrls`、`error` 等字段。
- 读取策略：只读取该网站，最多扫描 3 页；上游返回 `status: "failed"` 时以 `OBJECT_NOT_FOUND` 报错，不把失败行当正常联系信息。

### review

- 业务输入：以查询参数表达 `app`（必填）、`store`（`both`、`appStore`、`googlePlay`，默认 `both`）、`country`（两位码，默认 `us`）、`language`（两位码，默认 `en`）、`sort`（`newest`、`mostRelevant`，默认 `newest`）、`limit`（1–500，默认 50）。
- 地址示例：`gouda-studios-agent-bb5d583a@review=app=Spotify&store=both&country=us&language=en&sort=newest&limit=20`
- 业务输出：`type: "review"`，`data` 包含解析后的查询参数和 `items`，`items` 是该应用一页原始评价记录。上游没有独立评论 ID，因此不在外部伪造 `review` 行地址，评论行内嵌在该业务对象中。
- 读取策略：一次调用只读取指定的应用、商店、国家、语言和数量；不自动合并其他应用或后续页。

### transcript

- 业务输入：11 位 YouTube 视频 ID，放在 `transcript=` 后面。
- 地址示例：`gouda-studios-agent-bb5d583a@transcript=dQw4w9WgXcQ`
- 业务输出：`type: "transcript"`，`data` 为上游字幕记录，保留 `videoId`、`url`、`title`、`channel`、`channelUrl`、`status`、`languageCode`、`language`、`isGenerated`、`wordCount`、`durationSeconds`、`text`、`timestampedText`、`segments` 等字段。
- 读取策略：只按视频 ID 读取一条记录；上游明确返回无字幕、视频不可用、禁用字幕等错误时以 `OBJECT_NOT_FOUND` 报错，其他执行错误直接失败，不返回空壳数据。

### trend

- 业务输入：以查询参数表达 `term`（必填）、`geo`（默认 `US`，可为国家或地区码如 `US-CA`）和 `timeRange`（默认 `today 12-m`，仅允许上游文档列出的时间范围）。
- 地址示例：`gouda-studios-agent-bb5d583a@trend=term=ai%20agents&geo=US&timeRange=today%2012-m`
- 业务输出：`type: "trend"`，`data` 为上游关键词趋势记录，保留 `searchTerm`、`geo`、`timeRange`、`category`、`property`、`interestOverTime`、`interestByRegion`、`relatedQueries`、`relatedTopics`、`averageInterest`、`peakInterest`、`peakDate`、`status` 等字段。
- 读取策略：一次只读取一个搜索词的一个时间范围，不预取相关词、其他地区或其他关键词。

## 上游工具及中间转换

适配器只通过 `ctx.mcp.call` 调用 `gateway.yaml` 中声明的私有 `adapter_only` MCP 来源。每个来源对应一个上游 Actor 工具。

| 业务对象 | 网关来源 | 上游 Actor | `gateway.yaml` 中的工具名（见未实测说明） | 传入上游的主要参数 | 结果解析 |
|---|---|---|---|---|---|
| `contact` | `gouda_contact` | `gouda_studios/website-contact-extractor` | `gouda_studios--website-contact-extractor` | `startUrls: [url]`、`maxPagesPerSite: 3`、`defaultCountry: "US"`、`checkMx: false`、`respectRobotsTxt: true` | 从 MCP 结果取 `structuredContent` 或 JSON 文本，再取数组、`items`、`data`、`results`、`result` 或单对象记录 |
| `review` | `gouda_review` | `gouda_studios/app-store-google-play-reviews` | `gouda_studios--app-store-google-play-reviews` | `apps: [app]`、`stores`、`maxReviewsPerStore`、`sort`、`country`、`language`、`includeSummary: false` | 同上，得到一页评价行后包装为 `data.items` |
| `transcript` | `gouda_transcript` | `gouda_studios/youtube-transcript-extractor` | `gouda_studios--youtube-transcript-extractor` | `videos: [videoId]`、`languages: ["en"]`、`preferManual: true`、`includeSegments: true`、`includeSrt: false`、`maxVideos: 1` | 同上，按 `videoId` 找到记录；识别行内 `status: "error"` 及无字幕类错误 |
| `trend` | `gouda_trend` | `gouda_studios/google-trends-scraper` | `gouda_studios--google-trends-scraper` | `searchTerms: [term]`、`geo`、`timeRange`、`interestOverTime: true`、`interestByRegion: true`、`relatedQueries: true`、`relatedTopics: false`、`maxTerms: 1` | 同上，按 `searchTerm` 或 `type: "keyword"` 找到记录，检查 `status: "error"` |

其他转换规则：

- 地址中的 `contact=`、`review=`、`transcript=`、`trend=` 解析由 `index.mjs` 完成，调用者不需要先获取内部 ID。
- `review` 的 `country`、`language` 和 `trend` 的 `geo` 会统一转小写或大写后再传给上游。
- 上游返回 MCP `isError: true` 时，如果错误文本包含 401、403、token、OAuth、authorization、unauthorized、forbidden 等认证特征，适配器抛出带 `OBJECT_AUTH_REQUIRED` 的错误；其他上游错误直接失败。
- 上游返回非 JSON 文本、空响应或无法解析为记录时抛错，不构造伪造数据。
- 没有独立的地址格式校验或示例会生成不可解析的引用；所有示例都对应本适配器声明的对象类型。
- 未声明 `provides: ["search"]` 和搜索引擎。上游并非统一的候选发现搜索接口，四个对象都通过明确业务参数直接冷启动读取。

## 部署与网关配置

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按 V1 扩展包部署到 ASG。
2. `gateway.yaml` 中 `extensions` 的键严格为 `gouda-studios-agent-bb5d583a`，与 manifest 的 `id` 一致。
3. 所有上游来源使用远端 Streamable HTTP 地址 `https://gouda-studios-agent-tools.vercel.app/mcp`，并设置 `adapter_only: true`，不对外暴露为原生工具。
4. 代码无第三方依赖，仅使用 JavaScript ESM 与 Node 内置能力。

## 凭据要求

- 上游 `/mcp` 对真实工具调用要求 Apify 授权；仓库中的代理说明显示，缺少 `Authorization` 时返回 401，并提示使用 Apify OAuth 或 Apify API token。
- 需要设置环境变量 `GOUDA_MCP_AUTHORIZATION`，值为完整的 HTTP 头内容，例如 `Bearer <Apify API token>`。不要在仓库或文档中写入实际 token。
- 没有凭据时只能完成 MCP 初始化、`tools/list` 等开放握手，不能成功读取任何业务对象。因此本包没有可提供的无凭据成功示例。
- 上游 Actor 为按事件计费的付费服务；本适配器不绕过计费，仅按对象读取需要发起一次 Actor 调用。不同对象的具体价格和事件以上游当前页面为准。
- 站点另外提供了 x402 付费路径，但它不是 `ctx.mcp.call` 的上游 MCP 工具证据，本适配器未接入该路径。

## 未实测情况与注意事项

- 本次实现没有凭据，未实际调用 `tools/list` 或 `tools/call`，也未对示例做在线读取验证。
- `gateway.yaml` 中的工具名按 Apify MCP 对 Actor 工具常见的 `username--actor-name` 转换规则填写。如果远端实际 `tools/list` 返回的名称不同，只需把四个来源的 `tool` 字段改为远端真实工具名，业务对象和 `index.mjs` 的私有来源键不需要改。
- MCP 响应包装兼容 `structuredContent` 和 `content[].text` 中的 JSON，以及数组、`items`、`data`、`results`、`result` 和单条对象记录；如远端包装形式与这些不同，需要在 `toRows` / `parsePayload` 中补充解析，但不应改变业务输入输出。
- `contact` 的示例网站和 `transcript` 的示例视频是公开可访问目标，但上游是否成功抓取仍取决于 Apify 授权、Actor 可用性、目标站点或视频的字幕/反爬状态。
- `review` 上游没有评论唯一 ID，当前按应用维度返回内嵌评价页；若上游未来提供稳定评论 ID，可再评估是否为单条评论声明独立引用类型。
- `trend` 使用 Actor 名 `gouda_studios/google-trends-scraper`（工具页面和价格页给出的发布名）；仓库目录名与发布 Actor 名不完全相同，部署时以上游实际工具名为准。
