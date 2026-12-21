# Market News API 适配器

## 上游与地址

- 上游：`site.goat-lighthouse/market-news`，即 Market News API。
- 远端 MCP 地址：`https://goat-lighthouse.site/mcp`，使用 Streamable HTTP。
- 仓库与文档：`https://github.com/takashidoyle/crypto-news-x402-examples`、`https://goat-lighthouse.site/`。
- 适配器 ID：`market-news-b4ba7cb4`。平台名 `newsapi` 与适配器身份分开，不写进对象地址。

## 部署方式

- `gateway.yaml` 为三个只读免费原生工具分别建立独立 MCP 源：
  - `news_sample`：免费延迟新闻样本。
  - `list_supported_coins`：免费支持币种与新闻代码列表。
  - `market_catalogue`：免费目录。
- 三个源都通过远端 HTTP 传输，无额外请求头、无写操作。
- 扩展入口 `index.mjs` 只通过 `ctx.mcp.call` 调用上述三个源，并导出 `resolve` 与搜索 `engine`。

## 对象与搜索

- `news`：对应当前 `news_sample` 返回记录中的文章。内部把文章 URL、ID 或内容摘要编码成令牌；解析时重新读取样本并匹配。文章离开免费样本后会返回 `OBJECT_NOT_FOUND`，这是动态样本的正常限制。
- `coin`：对应 `list_supported_coins` 中的币种或新闻代码，例如 `BTC`。
- `api`：对应 `market_catalogue` 中的工具条目，例如 `news_sample`。
- 搜索：读取免费样本后按关键词过滤标题、摘要、来源、时间与评分说明，返回可解析的 `news` 引用。搜索不访问付费历史档案，只覆盖当前免费样本。

## 凭据与付费能力

- 已实现的三个免费工具按上游说明不需要 API Key、钱包或登录。
- 上游付费新闻、历史日档案、批量信号与年度公告等需要 x402 USDC 或 Bearer 通行证；本适配器未实现、未绑定这些工具，也不假设当前环境具备付费凭据。
- 若未来调用到需要认证的上游工具，错误会映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与假设

- 本次未对远端执行真实调用；未取得三个免费工具的完整输入/输出 Schema。
- 代码按上游 README 提到的字段做兼容性归一化，能处理数组以及常见的 `items`、`articles`、`coins`、`tools`、`data` 包装；若实际响应结构与这些假设不同，可能读取失败或找不到对象。
- 新闻地址示例来自上游 README 中公开的站点文章 URL 形式，用于展示编码格式；能否解析取决于该 URL 是否仍出现在 `news_sample` 当前样本中。
- 搜索是免费样本内的本地过滤，不代表完整 1,423 天档案检索能力。
