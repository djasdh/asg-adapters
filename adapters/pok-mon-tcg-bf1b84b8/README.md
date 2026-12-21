# 宝可梦集换式卡牌 ASG 单源适配器

适配器 ID：`pok-mon-tcg-bf1b84b8`。本适配器只通过 `ctx.mcp.call` 只读调用上游 MCP 工具，不写入数据，也不要求调用者先取得上游内部 ID 再拼参数。

## 业务能力

### 1. 搜索卡牌候选

- 输入：查询词，表示卡牌名称或名称片段。
- 输出：候选数组，每项包含可解析的 `ref` 和一行卡牌摘要文本。
- 上游工具：`ptcg_search_cards`。
- 中间转换：把查询词的 `name` 与召回上限 `limit` 传给上游；上限限制在 1 到 50。只保留有 `id` 和 `name` 的真实行，把每行转换成 `pok-mon-tcg-bf1b84b8@card=<id>` 引用。摘要使用上游实际返回的 `id`、`set_name` 或 `set_code`、`rarity`、`print_region`、`index_eur`。
- 约束：一次搜索只召回候选，不替调用者选择第一项，也不继续读取价格。

### 2. 读取单张卡牌 `card`

- 地址：`pok-mon-tcg-bf1b84b8@card=<cardId>`，例如 `pok-mon-tcg-bf1b84b8@card=bs-4`。
- 输入：卡牌 ID，支持当前规范 ID；若上游返回的 `legacy_id` 与请求的历史别名一致，也接受该别名。
- 输出：`type: "card"`，`data` 为上游返回的卡牌行，并在顶层 `links.prices` 给出该卡牌的价格对象引用。
- 上游工具：`ptcg_get_cards`，参数为 `{ ids: [cardId] }`。
- 中间转换：从上游 `cards` 数组中按 `id` 或 `legacy_id` 精确匹配请求值；不会把 `missing_details.suggested_id` 或近似候选自动当成目标。找不到时抛出 `OBJECT_NOT_FOUND`；只要匹配到一张就返回该卡牌并生成规范 ID 的价格链接。

### 3. 读取卡牌价格 `price`

- 地址：`pok-mon-tcg-bf1b84b8@price=<cardId>`，例如 `pok-mon-tcg-bf1b84b8@price=bs-4`。
- 输入：卡牌 ID；可直接冷启动，不需要先读取卡牌对象。
- 输出：`type: "price"`，`data` 包含上游卡牌摘要 `card`、完整价格观察数组 `prices`，以及上游存在时的 `withheld`；顶层 `links.card` 指回规范卡牌对象。
- 上游工具：`ptcg_get_card_prices`，参数为 `{ id: cardId }`。
- 中间转换：保留上游每条观察的 `source`、`variant`、`basis`、`amount`、`currency`、`locale`、`printing`、`condition`、`grading`、`as_of`、`sample_n`、`provenance`，不转换货币、不筛选品相或评级、不把第一条价格当成唯一价格。

### 4. 读取筛选词表 `reference`

- 地址：`pok-mon-tcg-bf1b84b8@reference=all`。
- 输入：无业务参数，固定使用唯一地址。
- 输出：`type: "reference"`，`data` 为上游返回的封闭词表对象。
- 上游工具：`ptcg_get_reference`，参数为 `{}`。
- 中间转换：把上游 `structuredContent` 中的 `reference`、`data` 或顶层对象规范化为词表对象。该工具是上游说明中不需要 API 密钥即可读取的公开工具，因此作为无凭据示例；实际响应形状仍需联调确认。

## 对象关系

`card` 的 `links.prices` 指向同一张卡的 `price` 对象；`price` 的 `links.card` 指回规范 ID 的 `card` 对象。关系只在读取时返回链接，不预取关联对象。其他筛选、排序、跨对象组合和导出由 Agent 决定。

## 部署

网关片段使用 `npx -y @pokemontcgapi/mcp@0.1.15` 启动上游 stdio MCP 服务。每个上游工具绑定一个独立来源实例，并设置 30 秒超时。运行环境需要 Node.js 20 或更高版本，以及能访问 npm 和 `api.pokemontcgapi.com` 的网络。

可选环境变量 `PTCG_BASE_URL` 可用于覆盖上游 API 基础地址；默认是 `https://api.pokemontcgapi.com`。

## 凭据要求

除 `ptcg_get_reference` 外，卡牌搜索、卡牌读取和价格读取都要求 `PTCG_API_KEY`。密钥通过网关的 `env:PTCG_API_KEY` 占位注入，不写入仓库或 README。上游可申请免费密钥；没有密钥时上述工具会返回错误，适配器会把明确的缺失凭据错误映射为 `OBJECT_AUTH_REQUIRED`。

上游也提供 Streamable HTTP 托管端点 `https://mcp.pokemontcgapi.com/mcp`，但它需要 OAuth 授权流程。本适配器未配置该远端方式，因为当前网关片段只声明环境变量凭据的 stdio 启动；如果改用远端，需要网关侧先完成 OAuth 令牌注入。

## 未实测情况与边界

- 本次未在真实凭据下执行任何工具调用；请求参数、字段和错误映射来自上游源码与 MCP 说明，需在实际部署后用有效 `PTCG_API_KEY` 验证。
- `reference=all` 依据上游公开路由设计为无凭据能力，但未做在线连通性测试；如果上游返回的不是结构化 JSON，适配器会报 `UPSTREAM_INVALID_RESPONSE`。
- 上游价格可能按账户方案隐藏部分分组；返回中的 `withheld` 会原样保留，不能把被方案隐藏理解为目录中不存在。
- 未实现图片识别对象：识别工具接受图片字节、消耗额度且不是按地址可冷启动读取的业务对象，当前材料也未给出可直接定位的图片对象地址格式，因此不把该工具伪装成普通对象读取。
