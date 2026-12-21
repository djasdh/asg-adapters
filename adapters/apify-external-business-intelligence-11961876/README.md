# Apify 外部商业情报适配器

- adapterId：`apify-external-business-intelligence-11961876`
- 平台身份与适配器身份分离：上游是 Apify External Business Intelligence MCP Server（远程 Streamable HTTP）；本适配器只暴露业务对象，不把上游工具逐一照搬。
- 目录对象：实现 `news` 与 `store`。上游的 `workflow` 在当前证据中只表现为 prompt、定时监控或 Apify Actor 运行，没有可通过 `tools/call` 读取的稳定工作流对象地址，因此未实现该类型。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本文件放入同一扩展包目录。
2. 在网关中加载扩展包，按 `gateway.yaml` 注册两个私有 MCP 来源；来源均为 `adapter_only: true`，只绑定本适配器。
3. 在网关进程环境中设置 `APIFY_TOKEN`。`gateway.yaml` 通过 `X-Apify-Token: "env:APIFY_TOKEN"` 传递凭据，不在源文件中写入任何实际凭据。
4. 上游为远程 Streamable HTTP，无需本地安装 npm 包。`timeout_ms` 设为 180000，因为上游工具会同步运行 Apify Actor，耗时可能明显高于普通查询接口。

## 凭据要求

- 上游允许无凭据进行 `initialize`、`tools/list`、`prompts/list` 等发现操作，但所有 `tools/call` 都需要 Apify API Token。
- 没有有效 `APIFY_TOKEN` 时，本适配器的对象读取和搜索都会失败：对象读取抛出 `OBJECT_AUTH_REQUIRED`，搜索返回 `{ok:false, error:{kind:"api", ...}}`。
- 上游工具调用可能按 Apify Actor 规则计费；本适配器不缓存结果，也不预取关联数据。
- 未包含任何实际 token、Cookie 或密钥。

## 业务输入与输出

### 新闻对象 `news`

- 地址：`apify-external-business-intelligence-11961876@news.q=<URL编码查询>&i=<零基序号>[&loc=<地区:语言>][&tf=<时间范围>]`
- 示例：`apify-external-business-intelligence-11961876@news.q=OpenAI&i=0`
- 业务输入：查询 `q`、该查询返回结果中的零基序号 `i`；可选 `loc` 表示 Google News 地区与语言（如 `US:en`），`tf` 表示时间范围（如 `7d`）。
- 业务输出：`{type:"news", data:{...上游新闻字段, query, resultIndex}}`。保留上游返回的标题、发布方、发布时间、链接、事件触发器、情绪、紧急度等字段，并附加定位信息。
- 约束：`i` 必须为非负整数且小于 50；查询结果不足时抛出 `OBJECT_NOT_FOUND`；上游记录缺少 `title` 时抛出 `OBJECT_UPSTREAM_ERROR`。

### 应用商店对象 `store`

- 地址一：`apify-external-business-intelligence-11961876@store.q=<URL编码查询>&i=<零基序号>`
- 地址二：`apify-external-business-intelligence-11961876@store.h=<应用句柄>`
- 示例：`apify-external-business-intelligence-11961876@store.q=product%20reviews&i=0`
- 业务输入：查询 `q` 加零基序号 `i`，或上游应用句柄 `h`；两者不能混用。
- 业务输出：`{type:"store", data:{...上游应用字段, query/resultIndex 或 sourceHandle}}`。保留应用名称、评分、评论数、定价、流失风险、开发者联系方式等字段。
- 约束：按查询读取时 `i` 小于 50；按句柄读取时要求上游在该次调用中恰好返回一个应用，零个抛出 `OBJECT_NOT_FOUND`，多个抛出 `OBJECT_AMBIGUOUS`；缺少 `appName` 时抛出 `OBJECT_UPSTREAM_ERROR`。

### 搜索能力

- 引擎：`gateway.search:apify-external-news`，`name` 为 `apify-external-news`，满足 `id = group + ":" + name`。
- 输入：查询字符串；`options.recallLimit` 控制目标召回数（内部限制在 1 到 50），`options.signal` 传递给上游调用。
- 输出：成功时为 `{ok:true, latencyMs, results:[{ref, text}]}`。`ref` 可直接交给对象读取；`text` 是单行新闻摘要，由标题、发布方、发布时间和链接拼接，避免换行把候选拆散。
- 失败时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`，不把上游错误当成数据对象。

## 上游工具与中间转换

| 绑定键（`ctx.mcp.call` 使用） | 上游原生工具 | 用途 |
| --- | --- | --- |
| `apify_ext_news` | `monitor_google_news_rag_triggers` | 新闻搜索与 `news` 对象读取 |
| `apify_ext_shopify_apps` | `audit_shopify_app_churn_leads` | `store` 对象读取 |

中间转换均由 `index.mjs` 完成：

- `news` 搜索：以 `mode:"news_headlines_intel"`、`queries:[query]`、`maxArticles:limit`、`decodeUrls:true`、`dedupeSimilarStories:true`、`watchDiff:false` 调用 `apify_ext_news`；有 `loc` 时转换为 `locales:[loc]`，有 `tf` 时转换为 `timeframe`。
- `news` 对象读取：用相同模式以 `maxArticles:i+1` 重新运行查询，取 `items[i]`，因此已知 ref 可冷启动读取，不依赖之前的搜索、会话或工具列表。
- `store` 按查询读取：以 `mode:"app_intelligence"`、`searchQueries:[query]`、`maxApps:i+1`、`watchDiff:false`、`crmPreset:"default"` 调用 `apify_ext_shopify_apps`，取 `items[i]`。
- `store` 按句柄读取：以 `appHandlesOrUrls:[handle]`、`maxApps:1` 调用同一绑定，并要求恰好一个结果，不擅自取首项。
- 响应解析：优先读取 `structuredContent`；否则解析 `content` 中的文本 JSON；期望信封包含 `items` 数组。`isError` 或缺少 `items` 都按失败处理。
- 错误转换：上游报错文本命中 token、未授权、401、403 等特征时，对象读取抛出 `OBJECT_AUTH_REQUIRED`，否则抛出 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_INVALID_REF` / `OBJECT_NOT_FOUND`。
- 关联与分页：当前两个对象均无额外关联对象或翻页需求，因此不生成 `links`，也不预取其他对象。

## 未实测情况

- 本次实现未使用真实 `APIFY_TOKEN` 进行线上调用，示例地址未做在线实测；它们会实际触发上游 Apify Actor 运行。
- 工具名、输入字段和输出信封依据所给仓库目录、README 与工具目录整理；节选未包含 `monitor_google_news_rag_triggers` 与 `audit_shopify_app_churn_leads` 的完整输入 Schema，尤其 `appHandlesOrUrls`、`watchDiff` 等字段按 README 表格使用。若远端实际 Schema 字段不同，相应读取可能返回上游错误。
- `news.q=...&i=...` 与 `store.q=...&i=...` 以“查询加当前返回序号”定位动态结果；上游排序变化后，同一地址可能指向不同条目。需要稳定定位应用时优先使用 `store.h=<句柄>`。
- 未验证远端是否对同步 Actor 运行施加低于 180 秒的超时；如网关或上游超时，需按实际环境调整 `timeout_ms`。
