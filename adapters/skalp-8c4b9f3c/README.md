# Skalp 单源适配器（skalp-8c4b9f3c）

## 身份与范围

- 扩展包 adapterId：`skalp-8c4b9f3c`。
- 平台来源：Skalp 远程 MCP，地址 `https://api.skalp.gg/mcp`，传输类型为 Streamable HTTP。
- 搜索运行时身份：`engine.group = "gateway.search"`，`engine.name = "skalp"`，`engine.id = "gateway.search:skalp"`，与 manifest 的 `search_engines[0].id` 一致。
- 只暴露业务原子能力：一次搜索返回候选；一次对象读取返回指定对象。不提供写入、取消订单、补发、改价、删除等上游操作，也不把上游工具逐个映射为业务能力。
- 支持的业务对象：`product`、`order`、`coupon`、`store`。

## 业务输入与输出

### 搜索

- 输入：`query` 查询文本；`options.recallLimit` 可选召回上限，默认 10，最大 50。
- 输出：`{ok:true, latencyMs, results:[{ref, text}]}`；失败时为 `{ok:false, latencyMs, error:{kind:"api", message}}`。
- `text` 为单行标题与摘要，包含对象类型、名称或编号、状态和 ID 等。`ref` 可直接交给对象读取使用。
- 搜索范围是当前 API 密钥绑定的单个店铺：前 100 个商品、前 100 个订单、全部优惠券，以及当前店铺自身。
- 每个候选都对应一个可解析地址：商品 `skalp-8c4b9f3c@product=<id>`，订单 `skalp-8c4b9f3c@order=<id>`，优惠券 `skalp-8c4b9f3c@coupon=<id>`，店铺 `skalp-8c4b9f3c@store=current`。

### 对象读取

- `skalp-8c4b9f3c@product=<idOrSlug>`：返回 `{type:"product", data}`。地址值先做 URL 解码，再传给上游。商品 ID 或 slug 均可；返回字段保持上游商品对象，不裁剪。
- `skalp-8c4b9f3c@order=<id>`：返回 `{type:"order", data}`。若订单含 `productId`，附带 `links.product = {ref, text}`，指向对应商品；不预取该商品。
- `skalp-8c4b9f3c@coupon=<id>`：返回 `{type:"coupon", data}`。
- `skalp-8c4b9f3c@store=current`：返回 `{type:"store", data}`。`data` 是从 `get_me` 返回的 `store` 中提取的店铺业务对象，不含当前密钥及其 scopes。其他 `store=<值>` 一律视为非法地址。
- 所有对象读取都直接使用已知 ref 冷启动，不依赖之前的搜索、工具列表或会话。

## 上游工具与必要转换

以下转换全部在 `index.mjs` 内完成；调用者不需要了解内部 ID 或先调用列表工具。

| 业务用途 | 网关源键 | 上游工具 | 传入参数 | 转换与校验 |
| --- | --- | --- | --- | --- |
| 搜索店铺 / 读取 `store=current` | `skalp_get_me` | `get_me` | `{}` | 取响应中的 `store`，校验 `id`、`name`、`slug`、`currency` 为字符串，只保留 `id`、`name`、`slug`、`currency`、`url` |
| 搜索商品 | `skalp_list_products` | `list_products` | `{limit:100, offset:0}` | 接受数组或 `{data:[...]}`；按商品字段构造单行摘要与索引文本 |
| 读取商品 | `skalp_get_product` | `get_product` | `{idOrSlug}` | 对 ref 中的值执行 `decodeURIComponent`；校验 `id`、`name` |
| 搜索订单 | `skalp_list_orders` | `list_orders` | `{limit:100, offset:0}` | 接受 `{data:[...]}` 或数组；按订单号、状态、金额、商品名、买家邮箱等构造摘要 |
| 读取订单 | `skalp_get_order` | `get_order` | `{id}` | 校验 `id`、`orderNumber`、`status`；由 `productId` 生成 `links.product` |
| 搜索优惠券 | `skalp_list_coupons` | `list_coupons` | `{}` | 接受数组或 `{data:[...]}`；按券码、描述、折扣类型等构造摘要 |
| 读取优惠券 | `skalp_get_coupon` | `get_coupon` | `{id}` | 校验 `id`、`code` |

补充转换规则：

- MCP 结果优先读取 `structuredContent`；没有时解析第一个文本内容块中的 JSON；解析失败则按文本错误消息处理。
- `isError: true` 的结果不会当作业务数据，而是抛出带错误码的异常。
- 搜索会把查询按空白拆成词项，要求所有词项都出现在候选的索引文本中，再按完全前缀匹配、命中词位置等做简单排序；这只是对已读取列表的本地筛选，不调用未在证据中出现的搜索接口。
- 搜索时只要商品、订单、优惠券三个主来源至少一个成功就返回结果；单个来源失败会被忽略，店铺读取失败也会被忽略。三个主来源全部失败时返回 `ok:false`。
- 对象读取失败时不做兜底、不返回空壳对象、不把第一项近似结果当成目标。

## 地址与链接规则

- 地址格式固定为 `skalp-8c4b9f3c@<type>=<value>`，`<type>` 只能是 `product`、`order`、`coupon`、`store`。
- 路径值必须非空、不得为 `.` 或 `..`、不得含控制字符；生成 ref 时统一用 `encodeURIComponent`，解析时解码。
- 只有订单对象返回 `links.product`。优惠券的 `productIds` 可能包含多个商品，契约中的单个 `links.<关系名>` 不足以无损表达，因此不生成链接，避免丢失或误导。
- 不返回 `links.next` / `links.prev`：当前四个对象类型均为单对象，没有把列表页伪装成对象。

## 错误处理

- 非法地址、错误编码、`store` 使用非 `current` 值：抛出 `OBJECT_INVALID_REF`。
- 上游错误消息包含 `401`、`403`、`unauthorized`、`forbidden`、`invalid api key`、`missing api key` 等认证信息：抛出 `OBJECT_AUTH_REQUIRED`。
- 上游错误消息包含 `404` 或未找到语义：抛出 `OBJECT_NOT_FOUND`。
- 其他上游错误或响应格式异常：抛出 `UPSTREAM_ERROR`。
- 搜索不抛出到调用方，而是把上述错误消息包装为 `{ok:false, latencyMs, error:{kind:"api", message}}`。

## 部署与凭据要求

- 将 `gateway.yaml` 片段并入网关配置；其中所有源都是 `adapter_only: true`，不要把它们暴露为通用原生工具。
- `extensions` 键严格为 `skalp-8c4b9f3c`，并列出全部 7 个源键。每个源绑定一个上游工具，传输均为远程 HTTP。
- 运行前设置环境变量 `SKALP_AUTHORIZATION`，值为 `Bearer ` 加上 Skalp API 密钥，例如形如 `Bearer sk_live_...` 的实际密钥。文档与上游 server.json 都要求 `Authorization: Bearer <API key>`；密钥本身不要写入 YAML、README 或扩展包源文件。
- API 密钥在 Skalp 控制台创建，并绑定到单个店铺；网页端远程 MCP 的所有读取都要求该请求头。若密钥缺失或失效，返回认证错误。
- 阅读操作通常需要 `products:read`、`orders:read`、`coupons:read`；`get_me` 在 SDK 文档中标注为无需 scope，但远程 MCP 仍要求携带 Bearer 密钥。若密钥缺少某个 scope，对应的搜索来源或对象读取会失败；搜索可能在只有部分 scope 时返回其他来源的结果。
- 无需 `SKALP_STORE_TOKEN`，因为本适配器不使用 Headless 公共店铺令牌；也不需要 webhook secret。适配器自身没有额外 npm 依赖，直接运行 `index.mjs`。

## 限制与未实测说明

- 未进行实际联网调用，也未在真实 Skalp 店铺上验证；当前环境未提供可用凭据或真实对象 ID。
- 证据只包含 Skalp 的远程 MCP 地址、认证头和 SDK 方法文档，没有提供远程 MCP 的 `tools/list` 结果或工具 Schema。因此 `gateway.yaml` 中的 7 个上游工具名（`get_me`、`list_products`、`get_product`、`list_orders`、`get_order`、`list_coupons`、`get_coupon`）及参数名（如 `idOrSlug`、`limit`、`offset`）是依据 SDK 方法名和参数名推导的约定，尚未与线上工具列表核对。若线上名称不同，必须同时修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 中的调用名/参数名后再部署。
- SDK 文档中的商品列表在不传分页参数时会自动翻完所有页；本适配器为了控制单次搜索成本，只读取前 100 个商品和前 100 个订单。超出该范围的订单或商品仍可通过已知 ref 直接读取，但不会被搜索发现。优惠券列表接口本身不分页，因此搜索覆盖全部优惠券。
- manifest 中的商品、订单、优惠券示例 `prod_xxx`、`ord_xxx`、`coup_xxx` 只是地址格式占位，并非真实存在的 ID；能否直接读到数据取决于目标店铺实际存在的对象。`store=current` 在有效密钥下是实际可读取的地址。
- 上游订单的 `serials` 字段按 SDK 类型只包含序列号 ID 和状态，不包含密钥值；本适配器原样返回，不额外读取或泄露序列号值。
- 未实现跨对象分析、组合筛选、导出、分页遍历或任何写入能力；这些应由 Agent 在 Python 中基于本适配器返回的对象与 links 自行决定。
