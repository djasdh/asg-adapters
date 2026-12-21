# NewsCatcher 单源适配器

适配器 ID：`newscatcher-e34a02cd`

上游是 NewsCatcher 托管的 NewsCatcher MCP 服务，仓库为 `Newscatcher/newscatcher-mcp`，远端 Streamable HTTP 地址为 `https://mcp.newscatcherapi.com/mcp`。本适配器只通过网关中的 MCP 源调用上游工具，不直接访问 NewsCatcher REST API。

## 提供的能力

- 搜索能力：`gateway.search:newscatcher-e34a02cd`。使用上游 `search_news` 搜索新闻故事，只返回能从上游响应中确认到 `story_id` 的候选，并把结果地址写成 `newscatcher-e34a02cd@news=<story_id>`。
- 对象 `news`：使用 `newscatcher-e34a02cd@news=<story_id>` 冷启动读取一个故事。适配器调用 `get_story`，请求参数使用文档所述的 story id；成功时保留上游返回的数据。
- 请求 `search_news` 时固定使用 `effort: "medium"`，上游文档说明该参数会影响费用；`get_story` 也会计费。本适配器不调用 `start_research`、`create_monitor`、`create_news_monitor` 等会启动任务或写入状态的操作。

## 地址与示例

`news` 的地址格式为 `newscatcher-e34a02cd@news=<story_id>`。示例中的 `story_id_from_search_news` 是占位符，不是上游真实 ID。真实 ID 必须来自 `search_news` 的结果；适配器不会自行编造 story ID。搜索返回的 ID 会做 URL 编码，读取时再解码。

## 凭据要求

上游要求 NewsCatcher 平台 API Key（也可按上游文档使用账号 OAuth 登录，但本网关配置只支持静态请求头）。部署前设置环境变量 `NEWSCATCHER_API_KEY`，网关会以 `x-api-key` 请求头发送。未设置或无效时，上游调用会失败，适配器对明显的鉴权错误返回 `OBJECT_AUTH_REQUIRED`。本说明不包含任何实际密钥。

## 部署

将 `gateway.yaml` 中的 `search.sources` 合并到网关配置，并把 `extensions.newscatcher-e34a02cd.mcp_sources` 指向两个 MCP 源实例。两个源分别绑定 `search_news` 和 `get_story`，使用远端 HTTP 传输；不需要本地安装 npm 包，也没有额外依赖。

## 未实测和已知边界

- 当前环境没有 NewsCatcher API Key，因此没有对真实上游进行端到端实测；也没有可用的无凭据公开读取示例。
- `get_story` 的请求参数按文档称为 story id，本实现发送 `story_id`。若上游实际参数名或响应字段发生变化，读取会返回上游错误或无法解析错误。
- 搜索优先解析 `structuredContent`；也支持内容为 JSON 的文本响应，以及对明确出现 `story_id`/`story id` 标签的文本做保守提取。不能识别 story ID 的上游响应会返回失败，而不是生成虚假引用。
- `company`、`event`、`music-track` 没有作为独立对象开放：没有查证到按稳定 ID 直接读取单一公司、单一事件或音乐曲目的只读接口。公司或事件相关报道可通过搜索能力查询；上游研究代理的 `start_research` 会创建计费任务，未作为只读对象适配。
