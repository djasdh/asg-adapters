# ALFA Google 新闻、RSS 与全文 Markdown 适配器

## 上游

- 扩展 ID：`alfa-google-news-rss-full-text-markd-fc05bfd1`
- 上游仓库：`ivmalinov/alfa-mcp-data-actors`
- 上游 Actor：`alfa_project/google-news-rss-article-scraper`
- 上游 MCP 端点：`https://alfa-project--google-news-rss-article-scraper.apify.actor/mcp`
- 传输方式：Streamable HTTP，远端服务。
- 适配器只读调用以下原生工具：`search_google_news`、`get_top_news`、`fetch_rss_feeds`、`extract_article_markdown`。

## 凭据要求

上游要求 Apify API Token，通过 `Authorization: Bearer <token>` 请求头传递。本适配器不包含任何实际凭据。

网关环境变量 `APIFY_AUTHORIZATION` 需要设置为完整的请求头值，例如：

```text
Bearer <Apify API Token>
```

未配置或 Token 无效时，上游工具错误会映射为 `OBJECT_AUTH_REQUIRED`。Apify 账户的可用额度取决于用户自己的套餐，适配器不假设存在免费额度。

## 可寻址对象

- `news` 集合
  - `...@news=top`：读取上游头条新闻，返回 `article` 引用记录。
  - `...@news=query=<URL 编码关键词>`：按关键词搜索 Google 新闻，返回 `article` 引用记录。
- `article`
  - `...@article=<URL 编码的文章真实地址>`：调用 `extract_article_markdown`，返回 `url`、`title`、`markdown`。
- `rss-feed`
  - `...@rss-feed=<URL 编码的 Feed 地址>`：调用 `fetch_rss_feeds`，返回 Feed 数据；RSS 条目内嵌在对象中，不生成额外对象引用。

示例：

```text
alfa-google-news-rss-full-text-markd-fc05bfd1@news=top
alfa-google-news-rss-full-text-markd-fc05bfd1@news=query=artificial%20intelligence
alfa-google-news-rss-full-text-markd-fc05bfd1@article=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FGoogle_News
alfa-google-news-rss-full-text-markd-fc05bfd1@rss-feed=https%3A%2F%2Ffeeds.bbci.co.uk%2Fnews%2Frss.xml
```

## 搜索能力

提供网关搜索引擎 `gateway.search:alfa-google-news-rss-full-text-markd-fc05bfd1`。搜索时调用 `search_google_news`，只返回含真实 HTTP(S) 链接的结果，并统一封装为单行文本的 `article` 引用。上游错误会返回 `ok: false` 及错误信息。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 对应的 `extensions` 和 `search.sources` 片段部署到 ASG 0.6.2 环境。
2. 在网关运行环境中设置 `APIFY_AUTHORIZATION`，值为 `Bearer <Apify API Token>`。
3. 重启或重新加载网关，使远端 MCP 源和扩展生效。

`gateway.yaml` 中四个原生工具各自绑定独立源，均设置 `adapter_only: true`；密钥仅使用 `env:APIFY_AUTHORIZATION` 占位。

## 未实测说明

- 本次未提供 Apify Token，因此没有对远端 MCP 做真实网络调用验证。
- 任务材料只给出了工具名称、功能和远端地址，没有给出各工具的完整输入输出 JSON Schema。当前实现按工具名称分别使用 `{query}`、`{}`、`{feedUrls:[url]}`、`{url}` 作为调用参数，并对常见返回字段做兼容解析；实际部署前应以真实账号核对参数名和响应字段。
- 搜索、头条、RSS、文章读取均依赖上游远端服务；网络异常、额度不足或上游字段变化会返回对应错误，不会构造空壳对象或伪造引用。
- `news=top`、`news=query=...`、`article`、`rss-feed` 的冷启动读取均直接调用上游工具，不依赖之前的搜索、会话或工具列表。
