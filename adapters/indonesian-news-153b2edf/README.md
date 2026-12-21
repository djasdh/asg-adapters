# Indonesian News 适配器

## 上游与平台

- 上游：`galih752/indonesia-mcp-servers` 仓库中的 `indonesian-news-mcp`，即 Apify 上的 **Indonesian News** MCP。
- 平台：Apify（托管 Streamable HTTP）。
- 地址：`https://galih-rakasiwi--indonesian-news-mcp.apify.actor/mcp`。
- 适配器身份：`indonesian-news-153b2edf`；平台身份与适配器身份分开，不把 Apify 写进业务对象类型。
- 上游只读工具：`latest_news`、`search_headlines`、`get_article`。

## 凭据要求

上游要求 Apify API Token，通过请求头传递：

```text
Authorization: Bearer <APIFY_TOKEN>
```

网关片段使用 `Authorization: "env:APIFY_AUTHORIZATION"`，因此运行网关时需要设置环境变量 `APIFY_AUTHORIZATION`，其值必须是**完整的请求头值**，例如 `Bearer <APIFY_TOKEN>`，不能只放 token。Token 从 Apify Console 的 Integrations 页面获取。

没有凭据时三个工具都无法读取，适配器会把鉴权类工具错误映射为 `OBJECT_AUTH_REQUIRED`。上游按成功工具调用计费，失败的调用不计费；本适配器不绕过计费，也不包含任何实际凭据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 片段放入网关扩展目录。
2. 在网关运行环境中设置 `APIFY_AUTHORIZATION`。
3. 确保网关加载 `extensions.indonesian-news-153b2edf.mcp_sources` 中的三个源；每个源只绑定一个上游工具。
4. 上游是远端 HTTP 服务，不需要 `npx` 或本地安装上游代码。

## 对象与地址

### `news` 最新头条集合

地址：

```text
indonesian-news-153b2edf@news=latest
```

解析时冷启动调用 `latest_news`，传入 `limit: 20`，不接受之前的搜索、会话或工具列表状态。返回 `collection` 形态的数据：`count` 为引用数，`items` 是 `{ref, text, version?}` 引用数组，每个 `ref` 指向对应文章的 `article` 对象。上游部分 RSS 源失败时会在 `errors` 中返回摘要；若没有任何条目且存在错误，则直接报错。

### `article` 单篇文章

地址：

```text
indonesian-news-153b2edf@article=<encodeURIComponent(文章 URL)>
```

解析时先解码并校验 `http/https` URL，再冷启动调用 `get_article`，返回标题、作者、发布时间、摘要、正文、图片与原始链接。上游明确返回 `error`（例如不支持的页面或抓取失败）时映射为 `OBJECT_NOT_FOUND`；响应缺少标题或 URL 时按上游错误处理。

`article` 的可用地址通常来自 `news=latest` 的 `items[].ref` 或搜索结果。清单中的 `article` 示例仅展示 URL 编码格式；实际文章请使用上游返回的 URL。

### 搜索

搜索引擎 `gateway.search:indonesian-news-153b2edf` 调用 `search_headlines`，在**最新头条标题**中匹配关键词，最多返回 30 条，每条结果是可解析的 `article` 引用和单行文本。`latest_news` 最多 20 条、`search_headlines` 最多 30 条，两者都没有翻页，因此本适配器不声明翻页链接。搜索只匹配标题，不是历史全文检索。

## 未实测与已知限制

- 本次未提供 Apify token，未对真实上游执行端到端调用；实现依据为上游 README 和 `src/main.py` 中公开的工具签名、返回字段说明以及 FastMCP 对字符串返回值的处理方式。
- 上游工具返回的是 JSON 字符串，不同 FastMCP 版本可能将其放在 `content[].text` 或 `structuredContent.result` 中；实现已兼容这两种形态。
- `latest_news` 依赖的 RSS 源可能部分失败；正文抓取依赖目标页面存在 `NewsArticle` JSON-LD，Tempo 页面可能需要住宅代理，失败时会表现为 `OBJECT_NOT_FOUND` 或上游错误。
- 未调用任何写操作；上游本身也只暴露上述只读工具。
