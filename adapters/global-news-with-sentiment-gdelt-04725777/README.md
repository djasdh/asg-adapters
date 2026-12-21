# GDELT 全球新闻与情感适配器

## 上游

- 名称：Global News with Sentiment (GDELT)
- Apify Actor：`richiedc95/global-news-scraper`
- MCP 地址：`https://mcp.apify.com?tools=richiedc95/global-news-scraper`
- 传输方式：Streamable HTTP
- 能力说明：全球新闻，带语调、人物、公司和地点信息；数据面向 GDELT 新闻检索场景。
- 上游源码与介绍：仓库 `richiedc95/richie-data`，网站 `https://richiedc95.github.io/richie-data/global-news-scraper/`。

## 适配对象与搜索

本适配器只声明能从现有材料合理确认的新闻对象，不把 `pdf`、`model`、`image`、`screenshot` 等注册表标签扩展成上游未证明存在的独立接口。

- `news`：一篇新闻文章。引用格式为：

  `global-news-with-sentiment-gdelt-04725777@news=<encodeURIComponent(url)>;<encodeURIComponent(query)>;<encodeURIComponent(title)>`

  三个部分依次是文章 URL、发现该文章时使用的查询词、文章标题。引用自包含定位信息，拿到 ref 即可冷启动解析，不依赖之前的搜索、会话或工具列表。

- 搜索：`global-news-with-sentiment-gdelt-04725777` 暴露一个 `general` 类搜索入口，接收关键词并调用上游 Actor 的 `query` 参数。搜索结果的 `ref` 可直接传给对象解析。

## 凭据要求

上游是 Apify 托管 MCP，需要 Apify API Token。`gateway.yaml` 将 `Authorization` 头设置为环境变量 `APIFY_TOKEN`，部署时该变量的值应为完整的 Authorization 头，例如：

```text
Bearer <你的 Apify API Token>
```

也可以按上游说明使用支持 OAuth 的客户端登录 Apify，但本网关片段采用 Bearer Token 方式。不要把真实 Token 写入仓库或本文档。未提供凭据时，上游会返回鉴权错误，适配器将其转换为 `OBJECT_AUTH_REQUIRED`（对象解析）或 `kind: "auth"`（搜索）。没有验证到无需凭据即可读取的入口。

## 部署

1. 部署本目录中的 `asg-extension.json`、`index.mjs`。
2. 将 `gateway.yaml` 中的片段合并到主网关配置，确认 `extensions` 下扩展键名保持为 `global-news-with-sentiment-gdelt-04725777`。
3. 在网关运行环境中设置 `APIFY_TOKEN`。
4. 重启或重新加载网关，确认 `gn_gdelt_news_actor` 已绑定上游 Actor 工具。

## 实现说明

- 所有上游访问都通过 `ctx.mcp.call` 调用唯一绑定的 Actor 工具，且只传 `query`；没有调用任何写操作。
- 上游调用结果兼容 `structuredContent` 和文本 JSON 两种形态，并对常见字段名做归一化。
- 搜索一次读取上游结果后在本地截取，最多返回 20 条，不向上游传递材料中未确认的条数或分页参数。
- 解析 `news` 时先按 ref 中的查询词重新读取并匹配文章 URL；若未命中且 ref 带标题，再用带引号的标题回查一次。新闻列表可能随时间变化，旧文章可能因此返回 `OBJECT_NOT_FOUND`。
- `links` 未额外生成，避免制造不可解析的关联引用。

## 未实测情况

本文档和代码未使用真实 Apify Token 联调，也未在在线网关上实测。材料节选只给出了 MCP 地址、鉴权方式和描述，没有给出 Actor 的输入 Schema、输出字段清单或 `tools/list` 结果。因此：

- `gateway.yaml` 按 Apify MCP 动态 Actor 工具的常见命名方式绑定为 `richiedc95--global-news-scraper`；如果当前账号实际暴露的工具名不同，需要以真实 `tools/list` 结果调整 `tool`。
- 实现仅传入证据中最可能通用的 `query` 参数，并假设上游返回新闻条目数组或可从中提取的 JSON；若上游实际返回异步运行信息、仅返回数据集地址，或需要不同的输入字段，当前实现会报错而不是伪造数据。
- 情感、人物、公司、地点字段的解析是兼容多种常见字段名的防御性处理；具体哪些字段非空取决于上游真实输出。
- 鉴权失败、空结果、非 JSON 响应和未找到文章均有错误分支，但这些分支没有在真实上游上逐一验证。
