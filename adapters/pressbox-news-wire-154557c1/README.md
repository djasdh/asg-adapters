# Pressbox News Wire 适配器

## 身份与范围

- 平台：Pressbox News Wire（公开只读新闻稿与公告）
- 适配器 ID：`pressbox-news-wire-154557c1`
- Manifest：`asg-extension.json`
- 入口：`index.mjs`
- 上游端点：`https://pressbox.com/mcp`
- 凭据：公开端点，不需要 Pressbox 登录、OAuth 令牌、API Key 或环境变量。
- 仅使用公开只读工具，不访问 `https://agent.pressbox.com/mcp` 私有工作区，也不执行发布、发送、购买或任何写入操作。

本适配器没有把上游工具逐个照搬为业务能力，只暴露两个业务对象和一个搜索能力。

## 业务能力

### 1. 搜索：`gateway.search:pressbox-news-wire-154557c1`

- 输入：`query`（必填，自然语言关键词或主题）；`options.recallLimit`（可选，限制返回候选数）；`options.signal`（可选，调用前检查取消状态）。
- 输出：`{ ok, latencyMs, results[] }`，每个候选包含：
  - `ref`：可直接冷启动读取的 `pressbox-news-wire-154557c1@release=<发布ID>` 引用；
  - `text`：单行文本，包含标题、发布日期、发布方、原始来源 URL 和摘要（若上游返回）。
- 失败：返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`，不返回空壳成功结果。
- 上游工具：`search_pressbox_news`。

### 2. `news` 集合对象

- `pressbox-news-wire-154557c1@news=latest`：读取最近发布的公开新闻稿列表。
- `pressbox-news-wire-154557c1@news=q=<URL编码关键词>`：按关键词检索并返回结果页。
- 输出：`{ type: 'news', data: { items: [{ ref, text }], source, query? } }`。
- `items` 中每一项都是对 `release` 对象的引用，不内嵌发布详情。
- 上游工具：`latest_pressbox_news`、`search_pressbox_news`。

### 3. `release` 对象

- `pressbox-news-wire-154557c1@release=<发布ID>`：按上游返回的发布 ID 直接冷启动读取一个已发布新闻稿。
- `pressbox-news-wire-154557c1@release=latest`：明确读取当前最新的一条已发布新闻稿。
- 输出：`{ type: 'release', data: <上游发布对象> }`。
- 上游工具：`get_pressbox_release`、`latest_pressbox_news`。

## 上游工具与绑定

`gateway.yaml` 为每个原生工具单独绑定一个只读 MCP 实例，并全部列入扩展的 `mcp_sources`：

| 网关源名 | 上游工具 | 用途 |
| --- | --- | --- |
| `pressbox_search_news` | `search_pressbox_news` | 搜索公开新闻稿 |
| `pressbox_latest_news` | `latest_pressbox_news` | 读取最新公开新闻稿 |
| `pressbox_get_release` | `get_pressbox_release` | 按发布 ID 读取单篇新闻稿 |

所有传输均指向公开远端 HTTP MCP，`timeout_ms` 为 30000。

## 中间转换

1. 响应解析：优先读取 MCP `structuredContent`；否则拼接 `content[].type === "text"` 的文本并尝试 `JSON.parse`，解析失败则保留文本用于错误说明。
2. 列表提取：兼容数组，以及 `results`、`releases`、`items`、`records`、`articles`、`news`、`documents`、`hits`、`edges`、`rows`、`data` 等常见包裹字段；`edges[].node` 会解包。
3. 发布 ID：优先读取 `id`、`release_id`、`releaseId`、`uuid`、`press_release_id`、`pressReleaseId`、`slug`；若缺失，则从真实来源 URL 的末段路径派生。不会编造 ID。
4. 引用编码：发布 ID 使用 `encodeURIComponent` 放入 `release=`；读取时解码，非法或空引用抛出 `OBJECT_INVALID_REF`。
5. 响应解包：`get_pressbox_release` 返回的 `release`、`press_release`、`pressRelease`、`result`、`item`、`data` 包裹层会被解开，保留上游对象字段。
6. 错误处理：工具 `isError` 会抛出带 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR` 的错误；结构不符合预期时抛出 `OBJECT_INVALID_RESPONSE`，不会把错误文本当成对象。
7. 参数兼容：节选未附上游工具入参 Schema。实现按文档中的“关键词搜索”和“发布 ID”语义发起只读调用，并在工具拒绝参数时按顺序尝试常见只读参数名：
   - 搜索：`{ query }`、` { q: query }`、`{ query, limit: 20 }`
   - 发布详情：`{ release_id: id }`、`{ id }`、`{ releaseId: id }`
   - 最新列表：`{}`、`{ limit: 20 }`

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 安装到 ASG 网关的扩展目录。
2. 网关需允许访问 `https://pressbox.com/mcp`。不需要 npm 安装包、不需要环境变量、不需要在网关侧配置密钥。
3. 若网络或网关策略限制出站 HTTPS，上游调用会失败并返回明确错误；此时需由部署方放行该公开端点。
4. 该适配器不依赖浏览器、会话、之前搜索历史或对话状态。

## 未实测与已知限制

- 未在真实 Pressbox 端点或真实 ASG 网关上运行验证；本包依据节选文档、工具名称和公开响应语义实现。
- 节选未包含 `search_pressbox_news`、`latest_pressbox_news`、`get_pressbox_release` 的完整 JSON Schema，因此参数名兼容逻辑是只读的防御性尝试，不能替代真实 Schema 验证。
- 节选未提供可核实的真实发布 ID，因此没有编造 `release=<具体ID>` 示例；`release=latest` 通过上游最新列表读取第一条“最新”发布，`release=<ID>` 则由搜索或最新列表返回的真实 ID 构造。
- `news=latest` 与 `release=latest` 要求公开端点当前至少存在一条已发布新闻稿；若上游返回空列表，`release=latest` 抛出 `OBJECT_NOT_FOUND`。
- 未声明 `newsroom` 对象，也未绑定 `get_pressbox_newsroom` 或 `get_pressbox_public_capabilities`：节选没有可核实的真实新闻室 slug 示例，且本适配器的业务对象限定为 `news` 与 `release`。
- 仅覆盖公开新闻稿。私有工作区、草稿、发布审批、记者发送、订阅结算、支付链接和批量记者邮箱导出均不在本适配器范围内。
- 上游正文属于第三方发布方陈述，应保留原始来源链接、日期和发布方归属；适配器不验证其真实性，也不声称独立媒体转载或 AI 引用。
