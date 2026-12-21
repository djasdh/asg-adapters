# FlickDirect 影视资料适配器

## 上游

- 名称：FlickDirect Movie MCP Server（`com.flickdirect.connect/flickdirect-connect`）
- 仓库：https://github.com/nrose101/flickdirect-movie-mcp-server
- 版本：服务端部署 `1.5.25.0`，插件元数据 `1.5.25`
- 地址：https://connect.flickdirect.com/mcp
- 传输：Streamable HTTP
- 凭据：公开服务，无需 FlickDirect 账号、API Key 或其他认证头。

## 适配器

- adapterId：`flickdirect-movie-6d9ba27e`
- 对象：`movie`，表示 FlickDirect 收录的电影或剧集资料。
- 搜索：`gateway.search:flickdirect-movie-6d9ba27e`，通过上游 `search_flickdirect_content` 按片名、演员或导演检索电影/剧集。
- 地址形式：
  - `flickdirect-movie-6d9ba27e@movie=<URL 编码的 FlickDirect 规范影片 URL>`：来自搜索结果的精确地址，直接调用影片详情工具。
  - `flickdirect-movie-6d9ba27e@movie=<URL 编码的片名>?year=YYYY`：例如 `flickdirect-movie-6d9ba27e@movie=Inception?year=2010`。解析时先按片名和可选年份检索影片，再取规范 URL 读取详情。
- 标题形式依赖上游检索结果；同名同年作品可能产生歧义，精确读取请优先使用搜索结果返回的规范 URL 地址。
- 仅绑定只读工具 `search_flickdirect_content` 与 `get_flickdirect_movie_details`，未调用兼容别名或任何写操作。

## 部署

将 `asg-extension.json`、`index.mjs` 与合并后的 `gateway.yaml` 片段部署到 ASG 0.6.2 环境。上游是远端 HTTP MCP，不需要安装 npm 包或本地进程；`index.mjs` 为单文件 ESM，无外部依赖。两个上游工具分别绑定到 `flickdirect_search_content` 和 `flickdirect_movie_details`，并只通过 `ctx.mcp.call` 访问。

## 未实测与边界

- 本环境未联网调用 FlickDirect 服务，示例 `Inception` 及工具实际响应字段未现场验证。
- 上游公开说明只明确给出工具名及部分参数名；详情工具的主 URL 参数按文档推断为 `url`，响应的 `structuredContent` 字段结构也未提供示例。实现使用常见字段别名提取标题、URL、年份和摘要，并在非结构化文本中尝试解析 JSON。
- 上游还提供新闻、评论、播客、视频等集合检索，但公开材料未说明其条目的稳定独立标识和逐条读取接口；为避免生成不可解析的引用，当前未将它们建模为独立对象。
- 解析失败会抛出 `OBJECT_INVALID_REF`；检索不到影片或详情地址抛出 `OBJECT_NOT_FOUND`；上游错误或响应格式异常抛出 `UPSTREAM_ERROR`。搜索失败时引擎返回 `ok:false` 及 `error.kind="api"`。
