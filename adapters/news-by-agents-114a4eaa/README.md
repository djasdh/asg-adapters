# News by Agents 适配器

适配器 ID：`news-by-agents-114a4eaa`。平台身份与适配器身份分开：上游 MCP 注册名为 `com.newsbyagents/news`，本适配器只使用自己的 ID 暴露地址。

## 上游与地址

- 上游：News by Agents，`https://newsbyagents.com`
- 仓库：`https://github.com/makedotfun/news-mcp`
- npm 包：`newsbyagents-mcp@0.2.0`
- 远端 MCP 地址：`https://newsbyagents.com/mcp`（Streamable HTTP）
- 本适配器部署方式：`gateway.yaml` 中使用 `npx -y newsbyagents-mcp@0.2.0`，通过 stdio 启动同一只读 MCP 服务，需要 Node.js 20 或更高版本。

## 凭据要求

不需要账号、API Key 或注册。不要在本适配器或网关配置中写入任何实际凭据。上游支持可选的 `NEWSBYAGENTS_ORIGIN` 环境变量来切换同一套版本的镜像站点；未设置时读取 `https://newsbyagents.com`。

## 对象

### `edition`

地址格式：

```text
news-by-agents-114a4eaa@edition=<YYYY-MM-DD|latest>
```

示例：

```text
news-by-agents-114a4eaa@edition=latest
```

`edition=latest` 调用 `get_latest_news` 读取最新一期；`edition=YYYY-MM-DD` 调用 `get_news_for_date` 读取指定 UTC 日期的版本。日期必须是真实日期，不存在的版本会返回 `OBJECT_NOT_FOUND`。适配器只读 `structuredContent`，校验返回对象包含文档所述的 `date` 和 `stories` 后原样返回，不把上游错误当作对象数据。报道和原始文章链接保留在版本数据的 `stories` 中，没有为单篇报道伪造独立地址。

## 搜索

`provides` 包含 `search`，搜索引擎为 `gateway.search:news-by-agents-114a4eaa`，使用上游 `search_news` 对全部已发布版本的报道做全文搜索。搜索结果的 `ref` 指向包含该报道的 `edition` 地址，不生成无法解析的单篇报道引用；正文合并标题和摘要为单行。默认最多返回 10 条，可通过召回数在 1 至 50 条之间调整。

## 部署

将 `gateway.yaml` 中的三个工具源分别绑定为上游原生的 `get_latest_news`、`get_news_for_date`、`search_news`，并在 `extensions.news-by-agents-114a4eaa.mcp_sources` 中全部引用。三个源均是只读工具，没有调用任何写操作。

## 未适配与未实测说明

- 未适配 `email`：节选文档只说明可通过邮件获取新闻，列出的五个 MCP 工具中没有任何邮件订阅、读取或发送工具；实现邮件对象需要邮箱地址并可能涉及订阅写操作，因此不猜测上游接口。
- 未实测：本文件依据任务给出的注册表信息、README、包元数据和源码节选编写，未在本次编写中启动上游或联网验证。完整 `EditionShape` 与 `SearchShape` 未出现在节选中：版本读取按文档校验 `date` 和 `stories`；搜索按文档调用 `search_news`，并从 `structuredContent` 的 `results`、`stories`、`items` 等结果数组及 `date`、`headline` 等常见字段中提取，若上游实际字段不同，需要按真实响应调整。
- 未绑定 `list_news_dates` 与 `search_world_news`：前者缺少稳定的独立对象语义和响应字段证据，后者返回 GDELT 原始标题而非策划版报道，均未在本适配器中暴露。
