# tensorfeed-d81fd86d

TensorFeed 单源只读适配器。对外只提供两个业务对象类型（`model`、`news`）和一个搜索入口（`gateway.search:tensorfeed`），不逐个照搬上游工具，也不暴露付费裁决、账户、watch 创建或删除等能力。

## 业务输入与输出

### model

- 输入引用：`tensorfeed-d81fd86d@model=<provider>/<model>`。
- `<provider>` 与 `<model>` 两段分别进行 URL 编码，名称内部的 `/` 写成 `%2F`。示例：`tensorfeed-d81fd86d@model=Anthropic/Claude%20Sonnet%204.6`。
- 读取时调用上游 `get_model_pricing`（无参数、免费、无需凭据），解析返回的文本定价表，再按 `provider` 和模型名精确匹配；两者都只忽略首尾空白、连续空白差异和大小写，不做模糊匹配，也不把第一个近似项当成目标。
- 返回 `{ type: "model", data }`，`data` 字段为：
  - `provider`：提供方名称；
  - `name`：模型名称；
  - `inputPricePerMillionUSD`、`outputPricePerMillionUSD`：每百万 token 输入/输出价格，`Free` 解析为 `0`；
  - `contextWindow`：将 `128K`、`1M` 这类文本换算为整数 token 数，无法换算时为 `null`；
  - `contextWindowRaw`：上游展示的上下文窗口文本；
  - `released`：上游展示的发布日期。
- 找不到模型时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`。

### news

支持两种可冷启动读取的地址：

1. 新闻列表页：`tensorfeed-d81fd86d@news=latest[?category=<category>&limit=<1-50>]`
   - `category` 为可选业务分类，最大 100 字符；`limit` 省略时默认为 `10`，范围 1-50。
   - 读取时调用上游 `get_ai_news`（`digest` 不使用，保持完整新闻条目），解析编号文本列表。
   - 返回 `{ type: "news", data: { kind: "feed", category, limit, articles } }`，文章行内放在 `data.articles` 中，不预取也不生成额外关联对象。
   - 上游没有 offset/cursor，因此不提供 `next/prev` 翻页；每次读取都是最新一页。

2. 单篇新闻：`tensorfeed-d81fd86d@news=article?url=<encoded-url>`
   - URL 必须整体 URL 编码；读取时拉取 `get_ai_news` 的最新 50 条并与 `url` 精确匹配。
   - 返回 `{ type: "news", data: { kind: "article", article } }`。
   - 上游没有独立的文章 ID，文章 URL 是唯一稳定标识；若文章已滑出最新 50 条，返回 `OBJECT_NOT_FOUND`，不伪造旧文章。

`articles` / `article` 中的单条字段为 `title`、`source`、`url`、`snippet`、`publishedAt`。搜索入口返回的文章引用都采用上述单篇地址，可独立冷启动读取。

## 搜索入口

- Manifest 与运行时标识均为 `gateway.search:tensorfeed`；`engine.name` 为 `tensorfeed`。
- 输入：`query`（必填，非空关键词）、`options.recallLimit`（默认 10，限制在 1-50）、`options.signal`（取消信号）。
- 实现：并行调用上游 `get_model_pricing` 与 `get_ai_news({ limit: 50 })`，在本地按大小写不敏感的关键词包含和词元重叠对模型、新闻做简单排序，返回 `results: [{ ref, text }]`；`text` 被压成单行。不是语义搜索。
- 无匹配时返回 `{ ok: true, results: [] }`。任一上游读取失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把工具错误包装成候选。
- 搜索仅用于召回，不依赖搜索结果缓存；候选 `ref` 直接再次 `resolve` 即可读取。

## 上游工具与中间转换

| 上游 MCP 工具 | 用途 | 鉴权 | 转换 |
| --- | --- | --- | --- |
| `get_model_pricing` | 读取全部模型定价 | 免费，无需 `TENSORFEED_TOKEN` | 解析 `AI Model Pricing` 文本中的提供方段落和模型行，拆分价格、上下文、发布日期 |
| `get_ai_news` | 读取最新新闻或按分类过滤 | 免费，无需 `TENSORFEED_TOKEN` | 解析编号文章文本，提取标题、来源、URL、摘要、发布时间；单篇读取时在最新 50 条中精确匹配 URL |

仅绑定以上两个真实存在的上游工具。`ask_tensorfeed`、`find_tensorfeed_data` 以及付费 verdict/series/watch 工具均未使用。

## 部署与凭据

- `gateway.yaml` 通过 `npx -y @tensorfeed/mcp-server@2.1.0` 启动 TensorFeed stdio MCP 服务，每个上游工具单独绑定一个 `adapter_only` 源，超时 30 秒。
- 运行环境需要 Node.js 与 npm 网络访问；固定包版本来自上游发布清单。
- 本适配器只调用免费工具，不需要任何凭据，也不需要设置 `TENSORFEED_TOKEN`。付费功能需要该凭据，但本扩展包没有声明或调用这些能力。

## 未实测与边界

- 本扩展包交付前未在真实网络、真实 TensorFeed MCP 进程下执行端到端实测；零依赖代码已按上游源码中的工具名、参数和文本输出格式实现。
- 示例中的模型名 `Anthropic/Claude Sonnet 4.6` 与新闻分类 `openai` 取自上游公开文档中的示例；上游目录或新闻源动态变化时，模型找不到会返回 `OBJECT_NOT_FOUND`，分类无文章时会返回空列表。
- 文章可读范围受上游最新 50 条限制；未实现重试、缓存或跨对象组合。
