# Resell Pro ASG 单源适配器

适配器 ID：`resell-pro-c644c85a`。上游是 Resell Pro 的远端 MCP 服务 `https://resellpro.com/mcp`，业务数据来自 Vinted 上被 Resell Pro 跟踪观察的商品与市场统计。

本适配器不逐个暴露上游工具，只提供两类业务原子能力：

1. 一次关键词搜索，返回可读取的 `listing` 候选引用。
2. 按已知引用冷启动读取 `listing`、`product`、`price` 三类对象。

`music-track` 在材料中没有对应的上游工具、数据结构或业务语义，因此未声明该对象。上游的店铺管理、写操作、草稿生成、反馈提交、提示词和 MCP Resource 均未暴露；它们的输出也不是本适配器要提供的业务对象。

## 对象与业务输入输出

### 搜索：`gateway.search:resell-pro-c644c85a`

- 业务输入：`query`，即 2–64 个字符的商品关键词；`options.recallLimit` 为期望召回数，内部限制为 1–50，未提供或无效时默认 10；`options.signal` 用于取消检查。
- 上游工具：`search_sold_items`。
- 中间转换：将查询词放入 `keywords`；用当前 UTC 时间生成最近 30 天的 RFC3339 `sold_observed_from` / `sold_observed_to`；排序固定为 `sold_observed_desc`；直接传入 `limit`。上游响应优先读取 `structuredContent`，否则解析文本内容中的 JSON。从响应中的 `items`、`results`、`listings`、`sales`、`rows` 或嵌套的 `data`、`result` 数组提取行；用 `item_id`、`id`、`vinted_item_id`、`listing_id` 生成规范的数字 ID。
- 业务输出：`{ ok, latencyMs, results }`。每项为 `{ ref, text }`，`ref` 形如 `resell-pro-c644c85a@listing=<item_id>`；`text` 是单行文本，包含标题、观察成交价（如有）、品牌、尺码、成色和 `item_id`。按 ID 去重，最多返回 `limit` 条。若上游标记 `demo.sample_data: true`，文本前加 `[样例数据]`。失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`；`available: false` 也按失败返回，不伪造成交数据。

### `listing`：Vinted 商品条目

- 引用格式：`resell-pro-c644c85a@listing=<item_id>`，其中 `item_id` 必须是正整数。
- 业务输入：仅数字 `item_id`。调用者无需先获取内部 ID 或其他参数。
- 上游工具：`get_item_details`，参数为 `{ item_id: Number(item_id) }`。
- 中间转换：解析引用中的数字 ID；从上游结果中取 `item`、单元素 `items` 或直接对象，并验证存在对象标识。若上游明确返回 `available: false`、缺少对象标识或对象为空，则抛出 `OBJECT_NOT_FOUND`。字段本身保持上游原样，不补造描述、价格、日期或图片。
- 业务输出：`{ type: 'listing', data, links? }`。`data` 是上游的商品详情对象。若详情中有可识别的品牌名，则提供 `links.price`，指向该品牌的 `price` 对象；不预取该关联对象。若上游错误表明未授权，错误码转为 `OBJECT_AUTH_REQUIRED`；地址格式错误为 `OBJECT_INVALID_REF`。

### `product`：按条件定义的 Vinted 细分市场

- 引用格式：`resell-pro-c644c85a@product?<查询参数>`。
- 业务输入：查询参数至少包含一个商品筛选条件：`keywords`、`brand`、`category`、`condition`、`size`、`color`、`material`、`video_game_platform`、`pattern`。可选 `min_price`、`max_price` 为非负数字；`country` 为两位字母国家代码；`period_days` 仅允许 `7`、`14`、`30`、`90`，缺省为 `30`。仅提供价格区间不算满足至少一个商品筛选条件。
- 上游工具：`analyze_market_segment`。
- 中间转换：解析 URL 查询参数，清理文本，将价格转为数字，校验国家代码和周期，最终组装为上游字段名。缺省周期显式补为 `30`。参数不足或格式错误抛出 `OBJECT_INVALID_REF`。
- 业务输出：`{ type: 'product', data }`。`data` 是上游细分市场聚合对象，包含上游实际返回的指标，例如观察成交量、成交价、售出时间、活跃挂单和售出率等；不重算、不补齐缺失字段。若上游返回 `available: false` 或 `demo.sample_data: true`，原样保留，由 Agent 判断是否可用于决策。

### `price`：品牌成交价格结构

- 引用格式：`resell-pro-c644c85a@price?<查询参数>`。
- 业务输入：必须且只能提供 `brand`（品牌名）或 `brand_id`（正整数字符串）之一；可选 `country` 为两位字母国家代码；可选 `period_days` 为 7–90 的整数。未提供周期时沿用上游默认值。
- 上游工具：`get_brand_breakdown`。
- 中间转换：解析查询参数；`brand_id` 转为数字；同时提供 `brand` 和 `brand_id`、两者都缺失、国家代码或周期非法时抛出 `OBJECT_INVALID_REF`。
- 业务输出：`{ type: 'price', data }`。`data` 是上游品牌价格结构对象，例如成交价格区间、热销分类、关键词、颜色和尺码等；保持上游原样，不将收入解释为利润，不补造缺失数据。若上游返回 `available: false` 或样例数据标记，原样保留。

## 使用的上游工具

- `search_sold_items`：搜索指定观察时间窗内首次被观察为已售的商品。
- `get_item_details`：按数字 `item_id` 读取单个商品详情。
- `analyze_market_segment`：读取按商品条件过滤的细分市场聚合。
- `get_brand_breakdown`：读取品牌层面的成交价格结构与驱动因素。

所有上游调用均为只读，且只经 `ctx.mcp.call` 完成。没有调用写工具、店铺管理工具、草稿生成工具或反馈工具。

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展目录；`gateway.yaml` 的片段并入网关配置，确保 `extensions` 下的键仍为 `resell-pro-c644c85a`，且 `mcp_sources` 中四个来源都存在于 `search.sources`。
2. 网关通过远端 Streamable HTTP 访问 `https://resellpro.com/mcp`，请求头使用 `X-API-Key: env:RESELLPRO_API_KEY`。部署环境必须设置 `RESELLPRO_API_KEY`，其值为 Resell Pro Max 账户生成的个人 API Key（通常以 `rp_live_` 开头）。不要把实际密钥写入 YAML、README 或仓库。
3. 该上游不保证匿名读取。材料表明交互客户端通常使用浏览器 OAuth，而无法运行浏览器 OAuth 的自动化客户端可使用个人 API Key，并支持 `Authorization: Bearer <key>` 或 `X-API-Key: <key>`。本适配器的静态网关配置采用 `X-API-Key`，因此需要 API Key 条件满足；如果网关环境只能提供 OAuth 访问令牌，可将环境变量值作为可用的 `X-API-Key` 或改为 Bearer 方案，但本包未实现 OAuth 流程。
4. `index.mjs` 为无依赖的单文件 ESM，可直接由网关加载，无需 `npm install`。`gateway.yaml` 中四个来源均为 `adapter_only: true` 的远端 HTTP MCP，超时为 30 秒。
5. 上游免费额度有限：材料说明免费方案每月共享 50 次 API/MCP 调用、每日上限 20 次，且单条成交或活跃挂单搜索可能占用单独的行额度。额度耗尽或返回限流说明时，适配器只转述上游错误，不估算缺失数据。

## 未实测情况与限制

- 本包没有使用任何真实凭据进行线上调用，因此没有实测上游是否接受当前请求头、免费额度是否可用、各示例查询当前是否返回数据。
- 工具名、参数范围和语义来自材料中的 README 与服务器清单；材料没有提供上游完整 JSON Schema 或真实响应样例。`index.mjs` 对常见的 `structuredContent`、文本 JSON、`item` 包装和常见数组字段做了兼容，但具体包裹字段仍可能因上游版本不同而变化，部署前应以实际凭据做一次搜索和三类对象的冒烟测试。
- `listing` 的示例 `1234567890` 只展示合法数字 `item_id` 的地址格式，材料未提供可核验的真实 Vinted 商品 ID，未实测该示例当前可读。实际使用时应先通过搜索取得真实引用，或由调用者提供已知的真实商品 ID。
- `product` 与 `price` 的示例使用材料中出现的 `carhartt` 和 `fr`，仍需有效凭据、可用额度以及上游当前有对应观察数据才能成功读取；无数据时上游可能返回空统计或 `available: false`。
- 搜索固定查询最近 30 天，不覆盖任意历史窗口，也不返回活跃挂单候选；`product` 聚合中可见活跃供给指标，但本适配器未把活跃挂单搜索单独暴露为能力。
- 成交仅表示商品首次被 Resell Pro 观察为已售，不是精确的 Vinted 交易时间；观察价格也不是核验后的实付金额，材料提示需保留 `price_estimated` 等上游标记。数据不是完整 Vinted 市场覆盖，不能据此保证销量、利润或转售结果。
- 上游若返回 `available: false`：`product` 与 `price` 保留该状态供 Agent 判断；`listing` 视为不可读对象并抛出未找到；搜索视为失败并返回错误信息。上游若返回 `demo.sample_data: true`：搜索结果会加 `[样例数据]` 前缀，对象数据保留原始标记；Agent 不应把样例数据用于真实采购或定价决策。
