# API Keg 实时新闻搜索适配器

## 上游与地址

- 上游服务：API Keg — Real-Time Global News & Entity Search（`news-pulse`）。
- MCP 地址：`https://news-pulse.apikeg.com/mcp`，Streamable HTTP 传输。
- 适配器标识：`keg-real-time-global-news-entity-sea-c95ef5d3`。
- 上游定位：搜索全球新闻文章、新闻稿、作者、实体、情绪，并读取全文。本适配器只实现其中可由搜索直接取得并重新定位的文章结果。

## 提供的对象与搜索

- 对象 `article`：一篇新闻文章在搜索结果中的记录。地址格式为 `article=query=<查询词>&rank=<从1开始的排名>`，例如 `keg-real-time-global-news-entity-sea-c95ef5d3@article=query=climate&rank=1`。
- 解析文章地址时，适配器会把查询词和排名转换为一次 `search_news` 调用，取回该查询下的对应结果。引用不依赖先前的搜索会话，但结果排名会随上游索引变化。
- 搜索入口 `gateway.search:keg-real-time-global-news-entity-sea-c95ef5d3` 返回上游实际搜索结果，每条结果的 `ref` 指向上述可再次解析的文章地址。
- 只读实现，仅调用 `ctx.mcp.call('search_news', { query, limit })`，不调用任何写操作，不直接访问网络。
- 当前不提供分页游标、全文抓取、实体或情绪独立对象；如需这些能力，应先补充上游工具级 Schema 后再扩展。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展目录。
2. 按 `gateway.yaml` 注册 MCP 源与扩展；源键名为 `keg_news_pulse_search_news`，原生工具为 `search_news`。
3. 为网关进程设置环境变量 `APIKEG_API_KEY`。该变量只保存 API Keg 的 Bearer 令牌，不写入本仓库或 README。

## 凭据要求

- 上游 MCP 支持账号 API Key 或 MCP OAuth 2.1。当前网关片段使用 `Authorization: Bearer <APIKEG_API_KEY>` 的等价形式，因此需要有效令牌。
- 上游公开说明提到每个账号每个端点每 24 小时有 3 次免费实时调用，但免费额度不等于无需凭据；未认证或额度耗尽时可能返回认证或付费相关错误。
- 如果部署环境只能使用 OAuth 浏览器登录，需先在网关侧取得等价 Bearer 令牌并放入 `APIKEG_API_KEY`，或自行调整传输配置。OAuth 自动登录未在本适配器中实现。
- 上游可能对部分请求返回 HTTP 402/x402 支付要求；本适配器不实现支付流程，遇到认证、额度或支付错误会抛出 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

- 本适配器未连接真实上游执行验证。
- 任务材料只提供服务描述、MCP 地址和仓库简介，未提供工具级 JSON Schema；实现依据服务描述假定上游存在 `search_news` 工具并接受 `query`、`limit` 参数。工具名、参数名、返回字段和认证方式均需在真实环境中确认。
- 响应解析兼容 `structuredContent`、文本 JSON，以及 `results`、`articles`、`items`、`news`、`documents`、`data` 等常见数组字段；若上游实际结构不同，会返回解析错误，而不会伪造文章数据。
- 文章对象保存上游返回的单条结果，不保证包含全文；排名定位依赖上游搜索排序，可能随时间变化。
- 未验证免费额度、OAuth、402 支付、限流和超时行为。
