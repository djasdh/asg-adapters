# apify-content-for-rag-b9ff1c45

Apify 托管 MCP 服务的内容读取适配器，面向 RSS/Atom 条目、播客 RSS 中已发布的文字稿以及公开 PDF 文本。平台身份为 Apify MCP，适配器身份为 `apify-content-for-rag-b9ff1c45`，两者分开。

## 业务能力

只暴露原子读取能力，不把上游工具逐个映射为业务能力：

- 搜索：`engine.runtime.search` 接收“RSS/Atom 地址 + 可选关键词”，在指定订阅源中检索当前条目，返回可解析的 `post` 候选引用。
- 读取 RSS/Atom 订阅源：`rss-feed=<URL编码的订阅源地址>`，返回 `post` 引用集合 `data.items`。
- 读取单个 RSS/Atom 条目：`post=<URL编码的订阅源地址>|<URL编码的条目URL/guid或#序号>`。
- 读取播客文字稿列表：`podcast=<URL编码的播客RSS地址>`，返回 `transcript` 引用集合 `data.items`。
- 读取单集文字稿：`transcript=<URL编码的播客RSS地址>|<URL编码的集URL/guid/title或#序号>`。
- 读取公开 PDF：`pdf=<URL编码的公开PDF地址>`，返回逐页文本、页数与合并文本。

所有对象都可以凭已知 ref 冷启动读取，不依赖之前的搜索、工具列表或会话。搜索只返回候选引用，不预取条目详情；集合只返回引用和摘要文本，不逐条拉取。跨对象组合、筛选、分析与导出由 Agent 自行完成。

## 业务输入

- `rss-feed`：一个 http(s) RSS/Atom 地址，URL 编码后放在地址中。
- `post`：两个部分，`|` 前是 URL 编码的订阅源地址，后是 URL 编码的条目标识；也支持 `#0`、`#1` 这样的显式序号，表示该次读取结果中的第 N 条。
- `podcast`：一个 http(s) 播客 RSS 地址，URL 编码后放在地址中。
- `transcript`：`|` 前是 URL 编码的播客 RSS 地址，后是 URL 编码的集标识或 `#序号`。
- `pdf`：一个 http(s) 公开 PDF 地址，URL 编码后放在地址中。
- 搜索查询：第一个空白前的部分必须是 http(s) 订阅源地址，之后可附加关键词；例如 `https://hnrss.org/frontpage AI`。

## 业务输出

- 搜索成功返回 `{ok:true, latencyMs, results:[{ref, text}]}`；失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。`text` 为单行标题与摘要。
- `rss-feed` / `podcast` 返回 `{type, data:{feedUrl, items:[{ref, text}]}}`。
- `post` 返回 `{type:'post', data:{feedUrl, ...上游条目字段}}`。
- `transcript` 返回 `{type:'transcript', data:{feedUrl, episodeKey, ...上游文字稿字段}}`。
- `pdf` 返回 `{type:'pdf', data:{url, pageCount, pages, text}}`，`pages` 保留上游页字段并归一化 `pageNumber` 与 `text`。
- 地址格式错误抛 `OBJECT_INVALID_REF`；上游未找到目标抛 `OBJECT_NOT_FOUND`；上游返回认证错误时抛 `OBJECT_AUTH_REQUIRED`；其他上游失败抛 `UPSTREAM_ERROR`。

## 上游工具与中间转换

- `ahmed-dot-fouaad82--rss-feed-reader`：用于搜索、`rss-feed` 与 `post`。适配器把订阅源地址包装为 `startUrls:[{url}]`，带上 `maxResults`，搜索时附加 `keyword`，并支持可选的 `since`。结果从 `structuredContent` 或文本 JSON 中提取，按 `url`/`link`/`guid`/`id` 生成 `post` 引用。
- `ahmed-dot-fouaad82--podcast-published-transcripts`：用于 `podcast` 与 `transcript`。同样以 `startUrls:[{url}]` 和 `maxResults` 调用；按 `url`/`episodeUrl`/`guid`/`id`/`episodeGuid`/`title` 生成 `transcript` 引用，缺失标识时退回 `#序号`。
- `ahmed-dot-fouaad82--public-pdf-text`：用于 `pdf`。以 `startUrls:[{url}]` 和 `maxResults` 调用，将返回的页数组归一化为 `pageNumber` 与 `text`，并拼接 `text`。
- 条目与文字稿的解析依赖 `findRows` 在常见数组字段中寻找数据行；不调用 `get-actor-run`、`get-dataset-items` 等辅助工具，也不猜测额外上游接口。

## 部署

1. 将四个文件放入扩展包目录，入口为 `index.mjs`。
2. 在 `gateway.yaml` 的 `search.sources` 中保留三个 `adapter_only` 的 MCP 绑定；每个原生工具单独一个实例，全部列入 `extensions.apify-content-for-rag-b9ff1c45.mcp_sources`。
3. 三个绑定均指向 `https://mcp.apify.com/?tools=...` 远端 streamable HTTP 端点，超时 120 秒，可按实际运行时间调整。
4. 设置环境变量 `APIFY_AUTHORIZATION`，值必须是完整的请求头值 `Bearer <你的 Apify API Token>`，不要把真实凭据写入 YAML、README 或仓库。

## 凭据要求

上游端点预加载了 Actor，按仓库说明在无认证时会返回 HTTP 401。必须提供 Apify API Token（或等价 OAuth 结果转换出的 Bearer 头）；本适配器只支持通过 `Authorization` 头传入，不实现 OAuth 登录流程。调用者需要自己的 Apify 账户，Actor 按结果计费，每个 run 的前若干结果免费，费用计入该账户。适配器本身不保存、不打印凭据。

## 未实测情况

- 本次交付未使用任何 Apify 凭据，未实际调用上游工具；所有调用、错误码映射、计费与认证行为均未在真实端点验证。
- 上游三个 Actor 工具的完整输入 Schema 未包含在给定节选中。本适配器依据仓库说明中的 `maxResults`、`keyword`、`since` 以及 Apify 常见的 `startUrls` 形式传参；若实际 Actor 输入字段名不同，需要在 `readRss`、`readPodcast`、`readPdf` 中按真实 Schema 调整。
- 上游返回体的精确结构未提供；`unwrapResult` 与 `findRows` 只做常见的结构化内容/文本 JSON 兼容解析，未覆盖真实返回样例。
- `podcast` 与 `transcript` 的示例使用公开播客订阅地址；该订阅是否在 RSS 中发布 `podcast:transcript` 未验证，若没有文字稿，示例会得到 `OBJECT_NOT_FOUND` 或空集合，应替换为确实发布文字稿的播客地址。
- 使用 `#序号` 的 `post`/`transcript` 示例依赖订阅源当前条目顺序，订阅更新后序号指向的对象会变化；稳定定位应使用搜索或集合返回的实际标识引用。
- 默认读取数量有限（RSS 25 条、播客 10 条、PDF 50 页、搜索默认 10 条），未实现上游分页游标，因为节选未提供分页参数证据。
