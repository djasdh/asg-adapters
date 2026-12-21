# Vectorial Data 市场新闻、宏观事件与股票研究适配器

## 上游与地址

- 上游：Vectorial Data 公共 MCP 服务，项目 `vectorialdata/vectorial-data-mcp`，版本 `1.4.0`。
- 远端地址：`https://vectorialdata.com/api/mcp?via=registry`，传输方式为 Streamable HTTP，无状态。
- 平台与适配器身份分离：平台是 Vectorial Data，适配器 ID 为 `vectorial-data-market-news-macro-eve-b51efe33`。

## 可寻址对象

- `news`：市场新闻。
  - `vectorial-data-market-news-macro-eve-b51efe33@news=latest`：最新一条市场新闻。
  - `vectorial-data-market-news-macro-eve-b51efe33@news=ticker=NVDA`：指定美股代码的最新一条相关新闻。
  - `vectorial-data-market-news-macro-eve-b51efe33@news=id=<id>`：按新闻 ID 读取单条新闻。
- `event`：Vectorial Economía 宏观事件。
  - `vectorial-data-market-news-macro-eve-b51efe33@event=latest`：最新一条宏观事件。
  - `vectorial-data-market-news-macro-eve-b51efe33@event=id=<id>`：按事件 ID 读取单条宏观事件。
- `stock`：公开股票研究。
  - `vectorial-data-market-news-macro-eve-b51efe33@stock=ticker=NVDA`：按美股代码读取公开研究。

`latest` 和 `ticker=NVDA` 地址可冷启动读取，不需要先执行搜索或浏览列表。`id=<id>` 需要调用方已知上游记录 ID；入口会把纯数字 ID 转为数字，其余 ID 按字符串传递。代码会去除股票代码首尾空格并转为大写。

## 使用的上游工具

仅调用文档明确列出的只读工具：

- `list_market_news`
- `get_market_news`
- `list_economic_events`
- `get_economic_event`
- `get_stock_research`

未实现 `get_latest_picks`、`get_portfolio_summary`、`verify_pick`、`get_verification_chain`，也未提供关键词搜索入口。`event` 对象承载宏观经济事件数据；没有为同一工具重复声明 `macro-data` 类型。

## 部署与凭据

按照 `gateway.yaml` 绑定上述五个原生工具即可，所有实例均指向远端 HTTP 地址，超时时间为 30 秒。上游为公开只读服务，文档声明无需注册、API Key 或登录，因此不需要配置环境变量密钥。若上游未来引入鉴权，需要在网关传输头中使用 `env:NAME` 占位并自行提供密钥，不得写入仓库。

## 未实测情况

本交付未对线上服务执行实际请求，仅依据上游 README 和工具说明编写。因此：

- 上游 `structuredContent` 或文本 JSON 的具体字段名和嵌套包装未获得响应样例；入口按工具文档寻找列表数组并保留返回对象，仅对空列表、空对象、非 JSON 和工具错误抛错。
- `get_stock_research`、`get_economic_event`、`get_market_news` 的参数名依据工具说明使用 `ticker` 或 `id`，未实现真实调用验证。
- 上游可能对单条记录返回非对象包装；入口只解包 `data`、`result`、`item`、`payload` 四个常见包装键，遇到其他结构时会保留外层对象或报格式错误。
- 未测试限流、服务不可用、语言参数及事件或新闻 ID 的真实格式。
