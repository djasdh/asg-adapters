# Adios 克罗地亚新闻适配器

- **适配器 ID：** `adios-croatian-news-2f4d3bd4`
- **上游项目：** [Shame625/adios-mcp](https://github.com/Shame625/adios-mcp)，官方服务标识 `hr.adios/news`
- **上游地址：** `https://adios.hr/api/mcp`，Streamable HTTP
- **上游版本：** `1.1.0`
- **凭据要求：** 无需 API Key、无需登录或 OAuth。上游是免费只读服务，但存在调用频率限制。
- **访问方式：** 适配器只通过 `ctx.mcp.call` 调用已配置的 `mcp` 数据源，不直接访问 HTTP，不执行写操作。

## 提供的对象

| 对象 | 引用格式 | 上游工具 |
| --- | --- | --- |
| `news` | `adios-croatian-news-2f4d3bd4@news=latest` | `get_latest_news` |
| `article` | `adios-croatian-news-2f4d3bd4@article=<文章ID>` 或 `...@article=latest` | `get_article` |
| `place` | `adios-croatian-news-2f4d3bd4@place=<URL 编码地点名>` | `resolve_place` |

`news=latest` 将最新新闻列表映射为文章引用集合；列表中的条目只有在能取得文章标识时才会生成 `article` 引用。`article=latest` 会先读取最新列表并选取第一篇带标识的文章，再读取文章详情，因此无需预先知道文章 ID 即可冷启动。`article=<文章ID>` 中的 ID 必须来自此前读取到的引用，适配器不会生成或猜测不存在的 ID。

`place=Zadar` 等地点引用会先进行 URL 解码，再交给 `resolve_place` 解析。地点名长度限制为 200 个字符。

## 搜索

适配器声明了搜索入口 `gateway.search:adios-croatian-news-2f4d3bd4`，实际调用上游 `search_news`，将结果转换为单行文本和可解析的 `article` 引用。查询词适合使用克罗地亚语，例如 `Zadar`、`cijene goriva`、`požar Split`。`recallLimit` 通过截断本地结果实现，默认 10 条，最多 50 条。

## 部署

将 `index.mjs`、`asg-extension.json` 与 `gateway.yaml` 一并部署。网关需支持 Streamable HTTP MCP 源，并按 `gateway.yaml` 中的四个数据源键名注册：

- `adios_croatian_news_latest`
- `adios_croatian_news_article`
- `adios_croatian_news_search`
- `adios_croatian_news_place`

`gateway.yaml` 中没有密钥或 `env:` 占位符，因为上游无需认证。

## 实现假设与未实测说明

现有材料只提供了上游 README 的工具名称和用途，没有提供各工具的完整输入、输出 JSON Schema。因此本适配器做了以下有限假设：

- `get_latest_news` 可无参数调用。
- `search_news` 接受 `query` 参数。
- `get_article` 接受 `id` 参数。
- `resolve_place` 接受 `query` 参数。

响应解析支持常见的结构化字段以及 `items`、`articles`、`news`、`results`、`stories`、`data` 列表包装；文章标识优先读取 `id`、`article_id`、`articleId`、`story_id`、`storyId`，也支持一层 `article` 或 `story` 嵌套。若上游实际字段名或参数名不同，可能需要根据真实 Schema 调整。上述调用、结果结构、文章 ID 形式和地点解析均**未在本次环境中实测**，尤其是 `resolve_place` 的输入参数名、`article=latest` 所依赖的最新列表顺序，以及真实返回是否始终包含可用文章标识。
