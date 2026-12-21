# GNews 单源适配器（gnews-6d27b089）

## 上游与地址

- 上游：GNews 官方 MCP 服务（`io.github.gnews-io/gnews`，仓库 `gnews-io/gnews-io-mcp-server`，版本 1.0.0）。
- 地址：`https://mcp.gnews.io/`，传输方式为远端 Streamable HTTP。
- 上游工具：`search`（关键词检索新闻）和 `top_headlines`（按分类、国家或语言获取头条）。适配器只调用这两个只读工具，不调用任何写操作。
- 无需安装或启动本地进程，直接使用托管服务。

## 部署与凭据

1. 在网关启动环境中设置 `GNEWS_API_KEY`。该值会由网关填充到 `gateway.yaml` 中的 `X-Api-Key: env:GNEWS_API_KEY`，不要写入配置文件。
2. GNews API Key 需要在 <https://gnews.io/register> 申请。本适配器不包含、不保存任何实际凭据。
3. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 放入网关的扩展配置后加载。`gateway.yaml` 为完整片段，包含 `search.sources` 和 `extensions.gnews-6d27b089`；两个上游工具分别绑定为独立 MCP 源，并设为 `adapter_only: true`，不作为裸工具直接暴露。
4. 未设置有效 Key 时，读取会失败并返回授权错误；本适配器没有无需凭据即可成功读取的示例。

## 对象模型

- `news`：一次关键词检索的结果快照。
  - 示例：`gnews-6d27b089@news=q=climate%20change&lang=en&max=5`
  - 支持参数：`q`（必填）、`lang`、`country`、`in`、`max`、`page`、`date_from`、`date_to`。`in` 仅允许 `title`、`description`、`content`；`max` 为 1–100。
- `headlines`：一次头条查询的结果快照。
  - 示例：`gnews-6d27b089@headlines=category=technology&country=us&max=5`
  - 支持参数：`category`、`country`、`lang`、`max`，至少提供一个。分类支持 GNews 文档中的 `general`、`world`、`nation`、`business`、`technology`、`entertainment`、`sports`、`science`、`health`。
- 两个对象都把文章行内放在 `data.articles` 中。上游只有检索与头条工具，没有按文章 URL 或文章 ID 读取单篇文章的接口，因此没有声明可独立寻址的 `article` 对象，也没有生成无法冷启动解析的文章引用。

## 搜索入口

扩展提供 `gateway.search:gnews-6d27b089` 搜索入口，直接调用上游 `search` 工具。由于单篇文章没有独立可取回的地址，搜索入口返回一个指向本次查询快照的 `news` 引用；解析该引用会重新调用上游搜索，不依赖之前的会话或工具调用。结果文本为单行摘要，包含总篇数及前三条标题和描述。

## 未实测情况

- 本次交付没有可用的 GNews API Key，未对托管 MCP 服务进行真实联网调用；密钥缺失、限流、上游返回结构差异等均未实测。
- 响应解析依据 GNews API v4 的 `totalArticles`、`articles` 及文章字段（`title`、`url`、`description`、`content`、`image`、`publishedAt`、`source`）以及 FastMCP 常见的 `structuredContent` / 文本 JSON / `result` 包装形式实现。若上游实际包装层级超出这些形式，会按上游格式错误抛出，而不会伪造数据。
- 分页通过 `news` 的 `page` 参数透传给上游；未额外生成翻页链接，以免在缺少默认页大小等信息时构造不可解析的引用。
