# Scholar Feed 单源适配器

适配器身份：`scholar-feed-57f67d35`。上游平台与适配器身份分开：上游是 Scholar Feed MCP（npm 包 `scholar-feed-mcp@3.22.1`，也提供远端 Streamable HTTP 地址），本包只以独立适配器身份对外提供业务对象与搜索能力。

## 业务输入

1. 论文对象
   - 地址：`scholar-feed-57f67d35@paper=<arxiv_id>`
   - 示例：`scholar-feed-57f67d35@paper=2407.15831`
   - 业务含义：按公开 arXiv ID 冷启动读取一篇论文，不需要先搜索或先获取内部 ID。

2. 引用集合对象
   - 地址：`scholar-feed-57f67d35@citation=<arxiv_id>:<direction>`
   - `direction` 只能为 `cited_by`（被引论文）或 `citing`（参考文献）。
   - 示例：`scholar-feed-57f67d35@citation=2407.15831:cited_by`
   - 业务含义：读取一篇论文某一方向的一页引用关系，列表项是指向 `paper` 对象的可解析引用。

3. 公开动态流集合对象
   - 地址：`scholar-feed-57f67d35@feed=<sort>[:<page>]`
   - `sort` 只能为 `trending`、`recent`、`impactful`；`page` 默认 1，范围 1 到 11。
   - 示例：`scholar-feed-57f67d35@feed=trending`、`scholar-feed-57f67d35@feed=recent:2`
   - 业务含义：无需查询词即可浏览公开动态论文流，返回一页论文引用记录，并通过 `links.next` / `links.prev` 提供后续页。

4. 搜索能力
   - 引擎 ID：`gateway.search:scholar-feed-57f67d35`
   - 引擎名：`scholar-feed-57f67d35`
   - 分组：`gateway.search`
   - 输入：`query`，以及可选的召回数量 `options.recallLimit`（默认 10，最大 50）。
   - 输出：单行文本候选数组，每项包含 `ref` 和 `text`，`ref` 可直接交给对象读取。

## 业务输出

- `paper`：返回 `type: "paper"`，`data` 为上游论文记录，顶层 `links.cited_by` 与 `links.citing` 指向该论文的两个引用集合对象。
- `citation`：返回 `type: "collection"`，`data.items` 为论文引用记录数组，每项含 `ref` 与单行 `text`；`links.anchor` 指回锚点论文。
- `feed`：返回 `type: "collection"`，`data.items` 为论文引用记录数组；满足条件时顶层 `links.next` / `links.prev` 给出前后页地址。
- 搜索：成功时返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 对象读取失败会抛错：无效地址使用 `OBJECT_INVALID_REF`，上游未找到论文使用 `OBJECT_NOT_FOUND`；上游错误会转换为可读错误信息。

## 使用的上游工具与中间转换

1. `search_papers`（网关私有源键 `scholar_feed_search_papers`）
   - 用于搜索能力：传入 `q`、`mode: "semantic"`、`limit`、`page: 1`，把上游 `papers` 数组转换为可寻址的 `paper` 引用候选。
   - 用于 `feed` 对象：无查询词时传入 `sort`、`page`、`limit: 20`，把上游 `papers` 数组转换为集合项，并根据页码和本页数量生成 `next` / `prev` 链接。
   - 上游 `papers` 中的论文记录仅保留具备合法 arXiv ID 的项，文本压缩为单行，避免拆成多条候选。

2. `get_paper`（网关私有源键 `scholar_feed_get_paper`）
   - 用于 `paper` 对象：传入 `arxiv_ids: [id]` 和固定的公开字段列表，读取单篇论文。
   - 从返回的 `papers` 数组中按去除版本号后的 arXiv ID 精确匹配目标论文；未匹配时返回未找到错误。
   - 请求中固定携带文档列出的公开字段（包括标题、作者、年份、分类、引用数、摘要等），不依赖之前的搜索或会话状态。

3. `get_citations`（网关私有源键 `scholar_feed_get_citations`）
   - 用于 `citation` 对象：传入 `arxiv_id`、`direction`、`limit: 50`。
   - 将返回的 `papers` 数组转换为 `paper` 引用记录。上游该工具没有游标分页参数，因此适配器只返回一页集合，不伪造下一页链接。

4. 响应解析
   - 优先读取 MCP 返回的 `structuredContent`；缺失时尝试解析文本内容。
   - 文本内容若带有上游“不可信论文内容”围栏标记，会先剥离围栏和后续提示文本，再解析 JSON。
   - 所有上游调用仅通过 `ctx.mcp.call` 只读访问。

## 部署说明

- 入口文件：`index.mjs`
- 网关配置：`gateway.yaml`
- 启动方式：通过 `npx -y scholar-feed-mcp@3.22.1` 启动上游 stdio MCP 服务。
- 每个原生工具分别绑定一个私有 `adapter_only` 源，并全部登记在 `extensions.scholar-feed-57f67d35.mcp_sources` 中。
- 默认超时为 30000 毫秒。
- 远端 Streamable HTTP 地址为 `https://mcp.scholarfeed.org/mcp?src=mcp-registry`，本包未改用远端地址，仍使用 npm 包 stdio 启动方式。

## 凭据要求

- 本适配器只调用 Scholar Feed 的公开只读工具：`search_papers`、`get_paper`、`get_citations`。
- 匿名调用无需 API Key，上游文档说明匿名额度约为每月 200 次请求。
- 上游支持可选的 `SF_API_KEY`，免费账号可提高到约每月 500 次并解锁个人图书馆等功能；本适配器不依赖这些账号能力，因此未在配置中强制要求该密钥。
- 如需在部署时使用密钥，应通过网关的 `env:SF_API_KEY` 占位方式注入，不得在文件或配置中写入真实凭据。

## 未实测情况

- 未在真实网络环境下调用上游服务，未验证匿名额度、实时返回字段或上游行为变化。
- 示例 arXiv ID 来自上游文档示例，仅用于说明地址格式；未实际确认示例对象在当前时刻的返回内容。
- 上游还有个人图书馆、收藏、订阅、笔记、全文读取、作者图谱、领域综述、研究空白等工具，其中部分需要账号，且不在本任务要求的最小对象集合内，因此未封装。
- 上游证据中没有任何天气工具或天气数据接口，因此未声明 `weather` 对象，避免伪造能力或伪造 ID。
- 上游的 v4 工具集默认不启用，本适配器只使用默认启用的公开工具；若上游调整工具名或响应结构，需要按新证据更新实现。
- 引用集合未实现跨页游标，因为上游 `get_citations` 只暴露 `limit` 与 `exclude_ids`，没有可验证的下一页游标。
- 动态流仅支持上游文档明确允许的无查询词浏览排序，并遵守前 200 条结果上限，因此页码限制为 1 到 11。
