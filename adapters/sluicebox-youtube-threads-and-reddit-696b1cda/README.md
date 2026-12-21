# sluicebox-youtube-threads-and-reddit-696b1cda

## 适配器身份与范围

- 适配器 ID：`sluicebox-youtube-threads-and-reddit-696b1cda`
- 上游：Apify 官方远程 MCP，地址为 `https://mcp.apify.com`，并在 URL 中预选了 6 个 Actorforge 的 YouTube、Threads、Reddit Actor。
- 只读原则：适配器仅调用上游只读辅助工具 `search-actors` 与 `fetch-actor-details`。不调用 `call-actor`，也不调用各 Actor 的专用工具，因为启动 Actor 会创建运行、消耗额度并产生写副作用，不属于只读读取。
- 因此本适配器提供的是 **Actor 目录发现与 Actor 定义读取**：可搜索 Apify Store 中的 Actor，并读取指定 Actor 的输入 Schema、文档与默认运行配置。它不直接产出视频转录、评论、帖子等内容数据；这些数据需要运行 Actor 后读取数据集，本版本未开放该写路径。

## 业务对象

### `actor`

- 地址格式：`sluicebox-youtube-threads-and-reddit-696b1cda@actor=<username/name 或 actorId>`
- 冷启动：已知 Actor 名称或 ID 即可直接调用 `resolve`，不需要先搜索。
- 典型示例（均来自上游预选列表）：

```text
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/youtube-transcript-scraper
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/youtube-comments-scraper
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/youtube-channel-scraper
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/threads-scraper
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/reddit-data-scraper
sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/reddit-subreddit-finder
```

- 业务输入：通过地址中的 `actor` 传入 Actor 的 `username/name` 或 Actor ID。`username~name` 形式会在内部规范化为 `username/name`。
- 上游工具：`fetch-actor-details`，调用参数为 `{ "actor": "<规范化后的 Actor 名称或 ID>" }`。
- 业务输出：`{ "type": "actor", "data": { ... } }`。`data` 直接来自上游返回的 Actor 定义，包含但不限于 `id`、`actorFullName`、`description`、`readme`、`input`（输入 Schema）、`defaultRunOptions`、`datasetItemProperties`、`webServerMcpPath`、`pictureUrl`。当上游只返回非 JSON 文本时，返回 `{ "actor": "...", "details": "..." }`。
- 必要的中间转换：
  1. 从地址中解析并校验 Actor 名称或 ID；
  2. 将 `username~name` 转为 `username/name`；
  3. 优先读取上游 `structuredContent`；若没有，则解析 `content` 中的文本 JSON；
  4. 如果返回对象外层有 `definition` 或 `actor` 包装，则解包后返回；
  5. 将认证失败映射为 `OBJECT_AUTH_REQUIRED`，将不存在映射为 `OBJECT_NOT_FOUND`，其他上游错误映射为 `OBJECT_UPSTREAM_ERROR`。

### 搜索能力

- 搜索入口：`gateway.search:sluicebox-youtube-threads-and-reddit-696b1cda`
- 业务输入：`query`（必填，自由文本搜索词），以及网关传入的召回数量 `options.recallLimit`（转换为上游 `limit`，限制在 1 到 50）。
- 上游工具：`search-actors`，调用参数为 `{ "query": "...", "limit": 10 }`。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每个 `text` 为单行摘要；每个 `ref` 为可被 `resolve` 直接读取的 `actor` 地址，例如 `sluicebox-youtube-threads-and-reddit-696b1cda@actor=actorforgehq/youtube-transcript-scraper`。
- 必要的中间转换：
  1. 清洗查询文本并限制长度；
  2. 解析上游 `structuredContent` 或文本 JSON；
  3. 兼容 `items`、`actors`、`results`、`data` 等候选数组字段；
  4. 从候选中优先组合 `username/name`，其次使用 `actorFullName`、`fullName`、`actorId` 或 `id`；
  5. 过滤无法构成合法 `actor` 引用的条目，并将多行文本压成单行。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message: "..." } }`。

## 上游工具与 gateway 绑定

| gateway 源键 | 上游原生工具 | 用途 |
| --- | --- | --- |
| `apify_actor_search` | `search-actors` | 搜索 Apify Store Actor 候选 |
| `apify_actor_details` | `fetch-actor-details` | 按 Actor 名称或 ID 读取 Actor 定义 |

两个源都绑定到同一个官方 Apify MCP 远端地址，分别对应一个原生工具实例；`extensions.sluicebox-youtube-threads-and-reddit-696b1cda.mcp_sources` 与上述键名完全一致。

## 部署与凭据要求

1. 部署 `asg-extension.json`、`index.mjs`、`gateway.yaml` 及本说明；无需安装 npm 依赖。
2. 在网关环境中设置 `APIFY_AUTHORIZATION`。由于 `gateway.yaml` 将该环境变量直接填入 `Authorization` 请求头，变量值应为完整的授权头内容，例如 `Bearer <你的 Apify API Token>`；不要把真实令牌写入任何文件。
3. 上游 API 令牌通常需要 Apify 账户的 API Token。Actor 搜索和公开 Actor 定义理论上可能允许匿名读取，但官方托管 MCP 可能统一要求认证；本适配器按需要认证的方式配置，实际是否可匿名使用未验证。
4. 该适配器不运行 Actor，因此不会产生 Actor 运行费用；但调用 `search-actors`、`fetch-actor-details` 仍受上游账户与凭据状态约束。

## 未实测情况与限制

- 本适配器未在真实 `https://mcp.apify.com` 上使用凭据做端到端实测。示例中的 Actor 名称来自上游任务 URL，响应字段解析依据节选源码中的 Actor 定义结构与 MCP 常见的 `structuredContent` / `content` 文本返回方式。
- `search-actors` 的候选字段可能存在上游版本差异，代码已兼容多个常见字段名；如果上游响应结构变化，需要按实际返回调整 `listCandidates` 与 `candidateRefName`。
- `fetch-actor-details` 若返回非 JSON 文本，适配器会将其作为 `details` 原样返回，而不是伪造结构化字段。
- 当前不返回 `links`，也不预取关联运行记录、数据集或其他 Actor；后续页和跨对象组合由 Agent 在业务层决定。
- 由于只读限制，本版本不能直接读取转录、评论、帖子等运行产物；如果需要这些数据，应在明确允许写操作和成本的前提下另行增加运行与数据集读取能力。
