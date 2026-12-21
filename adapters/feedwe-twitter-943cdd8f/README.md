# FeedWe 全网内容监控适配器

适配器 ID：`feedwe-twitter-943cdd8f`。平台身份是 FeedWe，适配器只负责把 FeedWe 的只读 MCP 工具映射为 ASG 对象和搜索能力。

## 上游与地址

- 上游：FeedWe 官方 MCP，`io.github.Saul-Zhang/feedwe-mcp-server`，版本 `0.2.0`。
- 远端 Streamable HTTP 地址：`https://feedwe.top/api/mcp`。
- 上游文档列出的工具：`check_connection`、`list_sources`、`get_latest_contents`、`search_contents`、`get_wechat_article_detail`、`build_digest_bundle`。
- 本适配器只调用其中四个只读工具：`list_sources`、`get_latest_contents`、`search_contents`、`get_wechat_article_detail`。没有调用任何写操作。

## 对象与引用

- `feedwe-twitter-943cdd8f@channel=<监控源 ID>`：单个已监控账号。运行时调用 `list_sources`，按监控源 ID 匹配。ID 会做 URL 编码。
- `feedwe-twitter-943cdd8f@video=<微信文章 ID>`：单篇微信公众号文章。运行时调用 `get_wechat_article_detail`，以单个 `id` 参数读取。
- `feedwe-twitter-943cdd8f@feed=latest`：最新多平台内容流的一页。可在后面追加查询参数：`platform`、`group`、`sourceId`、`sourceName`、`q`、`since`、`hours`、`cursor`。这些参数名来自上游 README 对 `get_latest_contents` 的说明。`hours` 必须为正数。
- `feed` 是带内联条目的专用对象，条目位于 `data.items`，不把每个条目伪造成独立引用。存在下一页游标时返回 `links.next`，指向下一页 `feed`；`channel` 在能取得明确 `sourceId` 时返回 `links.feed`。

## 搜索

搜索能力 ID：`gateway.search:feedwe-twitter-943cdd8f`。搜索调用 `search_contents`，只传已查证的 `q` 关键词参数。

搜索结果优先返回可再次解析的引用：微信平台且带内容 ID 的结果指向 `video`，其余带监控源 ID 的结果指向 `channel`；无法构造可解析引用的条目会被跳过。结果文本为单行，包含标题、来源、平台和摘要。

## 部署与凭据

需要 FEEDWE API Key。FeedWe 注册后可生成个人密钥，文档说明新账号含 3 天免费试用。

- 部署方式：远端 HTTP，网关按 `gateway.yaml` 为四个上游工具分别建立实例。
- 必需环境变量：`FEEDWE_API_KEY`。该变量由网关通过 `env:FEEDWE_API_KEY` 注入请求头 `x-api-key`，不要在 YAML 或代码中写真实密钥。
- 本适配器不提供免凭据访问，也没有可在无凭据条件下成功读取的公开动态数据示例。
- 上游文档也支持 `Authorization: Bearer <key>` 和本地 `npx -y feedwe-mcp-server` 的 stdio 方式；本部署片段选择远端 HTTP。

示例中的 `src_1`、`art_1` 只表示引用格式，不代表已存在的上游 ID。实际可用引用应来自 `list_sources`、`get_latest_contents`、`search_contents` 的返回数据，或调用方已知的微信文章 ID。

## 未实测情况

当前没有 FeedWe API Key，因此未执行真实上游调用，也未验证以下内容：

- `list_sources`、`get_latest_contents`、`search_contents`、`get_wechat_article_detail` 的实际返回字段名和错误文本。
- 监控源 ID、微信文章 ID 的具体格式，以及 `get_wechat_article_detail` 单篇调用是否确为 `{ id }`。
- `get_latest_contents` 的空参数行为、游标字段名和游标值格式。
- `search_contents` 除 `q` 外的参数，以及搜索结果中内容 ID 是否能直接用于文章详情读取。
- 各平台内容条目的实际字段差异。

实现按公开文档和常见响应结构做了兼容解析：优先读取 `structuredContent`，否则解析文本内容中的 JSON；列表会尝试若干常见数组字段；识别不到必要数据或上游返回错误时会抛出带 `code` 的错误，而不是把错误包装成对象或空壳数据。若实际响应与上述假设不同，需要根据真实响应调整字段映射。
