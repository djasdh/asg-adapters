# 信号早报适配器（signal-brief-43f6651e）

本扩展包把 Signal Brief（信号早报）公开只读 MCP 的新闻、标的检索和行情技术指标能力，整理为三个业务对象 `news`、`stock`、`price`，以及一个标的搜索入口。适配器身份为 `signal-brief-43f6651e`，上游平台名称为 Signal Brief，不作为本适配器身份使用。

## 对外能力与对象

### 1. `news`：新闻信号快照

- 业务输入
  - `signal-brief-43f6651e@news=query=<关键词>[&sentiment=<all|bullish|bearish|risk|neutral>][&limit=<1-20>]`
    - 按中文或英文关键词读取一页新闻信号。
    - `sentiment` 省略时为 `all`；显式传 `all` 时不向上游发送该参数。
    - `limit` 省略时默认 10，允许 1 至 20。
  - `signal-brief-43f6651e@news=top[&category=<分类>][&multi_source_only=true][&limit=<1-25>]`
    - 按分类读取当期高信号新闻；`category` 省略时为 `all`。
    - `multi_source_only` 支持 `true`、`false`、`1`、`0`，默认不启用。
    - `limit` 省略时默认 10，允许 1 至 25。
  - 分类遵循上游枚举：`all`、`finance`、`ai_tech`、`ev_auto`、`dev_sec`、`startup`、`world`、`science`、`crypto`、`cn`、`gadgets`、`gaming`、`health`、`sports`。
- 业务输出
  - `type: "news"`，`data` 保留上游快照字段，例如 `generated_at`、`query`、`expanded_terms`、`matched`、`category`、`count`，并要求存在 `signals` 数组。
  - 单条新闻直接内嵌在 `data.signals` 中，字段以上游返回为准，例如标题、分类、来源、信号分数、情绪、影响、要点、实体、时间戳和原文链接。
- 上游工具
  - `search_signals`：对应 `news=query=...`。
  - `get_top_signals`：对应 `news=top...`。
- 中间转换
  - 解析地址参数并校验关键词、情绪、分类、布尔值和数量范围。
  - 解析 MCP 文本 JSON，检查 `signals` 数组存在。
  - 上游没有按事件 ID 读取单条新闻的工具，因此不生成无法冷启动解析的单条新闻引用；新闻条目内嵌在快照对象中。

### 2. `stock`：标的档案

- 业务输入
  - `signal-brief-43f6651e@stock=<代码>`，例如 `NVDA`、`0700.HK`、`BTC-USD`。
  - 代码会去除首尾空白并转为大写，格式需符合上游允许的标的代码字符集。
- 业务输出
  - `type: "stock"`，`data` 为精确命中的上游标的记录，包含 `symbol`、`label`、`long_name`、`exchange`、`type`、`builtin`、可能存在的 `interactive_chart_url`。
  - 顶层 `links.price` 指向同一代码的 `price` 对象，不预取行情。
- 上游工具
  - `search_market_ticker`，参数 `{ query: "<代码>" }`。
- 中间转换
  - 在返回的 `results` 中查找代码完全相等的记录。只有唯一精确匹配才作为目标；不会把近似匹配或首项当成指定标的。
  - 找不到精确匹配时抛出 `OBJECT_NOT_FOUND`。
  - `links.price.ref` 使用完整适配器引用格式 `signal-brief-43f6651e@price=<编码后的代码>`。

### 3. `price`：实时行情与技术指标快照

- 业务输入
  - `signal-brief-43f6651e@price=<代码>`，例如 `NVDA`、`BTC-USD`、`0700.HK`。
- 业务输出
  - `type: "price"`，`data` 为上游 `get_asset_technicals` 返回的报价与技术指标，保留 `symbol`、`label`、`currency`、`exchange`、`price`、`pct`、`high_52w`、`low_52w`、`pos_52w`、`returns`、`technicals`、`history_points_1y` 等字段。
  - 顶层 `links.stock` 指向同一代码的 `stock` 对象，不预取标的档案。
- 上游工具
  - `get_asset_technicals`，参数 `{ symbol: "<代码>", include_news: false }`。
- 中间转换
  - 解析并校验代码；强制 `include_news: false`，避免为行情对象顺便读取关联新闻。
  - 删除上游可能返回的 `matched_news` 和 `matched_news_count` 字段。
  - 校验响应 `ok` 不为 `false`、`symbol` 存在且 `price > 0`，并确认返回代码与请求代码一致。
  - 标的不存在或行情不可用时抛出 `OBJECT_NOT_FOUND`。

## 搜索能力

- 搜索入口身份
  - `group: "gateway.search"`
  - `name: "signal-brief-43f6651e"`
  - `id: "gateway.search:signal-brief-43f6651e"`
- 业务输入
  - 查询词 `query`，支持中英文公司名、标的名称或代码。
  - `options.recallLimit` 控制返回数量；未提供或无效时默认 10，最多 10 条，因为上游 `search_market_ticker` 每次最多返回 10 条结果。
- 业务输出
  - 成功时返回 `{ ok: true, latencyMs, results }`，每个候选为 `{ ref, text }`。
  - `ref` 指向 `stock` 对象；`text` 为单行文本，包含名称、代码、交易所和类型。
  - 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 上游工具
  - `search_market_ticker`，参数 `{ query: "<查询词>" }`。
- 中间转换
  - 将上游 `results` 中的每个合法 `symbol` 转为 `signal-brief-43f6651e@stock=<编码后的代码>`，并压缩文本为单行，避免拆成多个候选。
  - 非法代码记录会被跳过；上游响应缺失 `results` 时作为错误返回。

## 错误处理

- 地址格式错误、非法枚举值、非法数量范围或编码错误：抛出带 `code: "OBJECT_INVALID_REF"` 的错误。
- 精确标的缺失、新闻响应缺少 `signals`、行情无有效价格：抛出 `code: "OBJECT_NOT_FOUND"`。
- MCP 返回 `isError`、空内容、无法解析的 JSON 或结构异常：抛出带 `UPSTREAM_ERROR` 或 `OBJECT_NOT_FOUND` 的错误；`isError` 文本中明确包含 404、未找到、无数据等语义时使用 `OBJECT_NOT_FOUND`。
- 搜索入口捕获所有异常并转为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 所有上游调用只通过 `ctx.mcp.call` 完成；对象读取不依赖之前的搜索、工具列表、会话状态或对话。

## 部署与绑定

1. 将本目录四个文件作为 V1 扩展包加载，`manifest.id` 为 `signal-brief-43f6651e`。
2. `gateway.yaml` 为四个上游工具分别绑定一个私有 `adapter_only` 源：
   - `signal_brief_search_signals` → `search_signals`
   - `signal_brief_top_signals` → `get_top_signals`
   - `signal_brief_search_market_ticker` → `search_market_ticker`
   - `signal_brief_asset_technicals` → `get_asset_technicals`
3. `extensions` 键严格使用 manifest 的 `adapterId`：`signal-brief-43f6651e`，其 `mcp_sources` 非空、无重复且全部属于 `search.sources`。
4. 四个源均使用远端 Streamable HTTP MCP 地址 `https://signal-brief-mcp.signal-brief-ctang.workers.dev/mcp`，超时 30000 毫秒。
5. 若部署自有 Signal Brief 上游，只需在 `gateway.yaml` 中替换四个源的 URL；适配器代码无需改动。

## 凭据要求

- 上游公开 MCP 标注为无需鉴权，本适配器不要求任何 API Key、Cookie、用户登录或账号。
- `gateway.yaml` 不需要 `Authorization` 请求头，也不需要环境变量占位；本文档不包含任何实际凭据。
- 运行环境必须能够通过 HTTPS 访问上游 MCP 端点。

## 未实测情况与边界

- 本包根据固定任务给出的仓库节选、MCP 服务端实现和行情服务端实现编写，未在真实网关中加载，未实际联网调用上游 MCP，也未对线上返回的实时新闻、行情或标的搜索结果做过实测。
- `news=query=英伟达` 与 `news=top&category=ai_tech` 依赖上游当期存在匹配新闻；若上游快照为空或接口行为变化，实际结果可能为空数组或报错。
- `stock=NVDA`、`stock=0700.HK`、`stock=BTC-USD` 依赖上游 `search_market_ticker` 返回精确代码；若 Yahoo Finance 实时搜索或直连探测暂时不可用，精确匹配可能失败并返回 `OBJECT_NOT_FOUND`。
- `price=NVDA`、`price=BTC-USD`、`price=0700.HK` 依赖上游 `get_asset_technicals` 能取得有效行情；行情源限流、停牌、代码下架或返回空数据时会失败。
- 上游 `search_signals` 只覆盖当前去重事件集，事件滚动更新后，旧查询快照中的条目可能不再出现在后续结果中。
- 搜索入口只返回 `stock` 候选，不把新闻快照伪装成单条可引用新闻；新闻检索通过 `news` 对象的 `query` 地址直接读取。
- 上游未提供按事件 ID 读取单条新闻的已证实工具，因此没有生成单条新闻引用，也没有猜测或伪造事件 ID。
- 不包含上游的实体时间线、催化日历、市场总览、AI 问答、订阅、推送、统计或写操作能力。
