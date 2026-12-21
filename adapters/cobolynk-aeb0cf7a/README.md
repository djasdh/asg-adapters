# Cobolynk 店铺适配器（cobolynk-aeb0cf7a）

## 身份与范围

- **适配器身份**：`cobolynk-aeb0cf7a`，与 `asg-extension.json` 的 `id`、`gateway.yaml` 中 `extensions` 的键一致。
- **平台/上游身份**：Cobolynk，上游注册名 `com.cobolynk/shop`，仓库 `LineBundle/cobolynk-assistant`，提交 `2529819bd3c4404d07fbd32cd60f54903d0dd1ac`，MCP 端点 `https://mcp.cobolynk.com/mcp`。
- 仅提供只读业务能力：搜索订单与商品候选、读取单个订单、读取单个商品、读取店铺今日收款汇总。
- 不把上游工具逐个暴露为业务能力；写操作、确认卡片、退款、打款、付款链接、自动化、配送列表和首页汇总均不在此包内。

## 业务输入

### 对象引用

| 对象 | 引用格式 | 业务含义 | 调用上游 |
| --- | --- | --- | --- |
| `earnings` | `cobolynk-aeb0cf7a@earnings=today` | 店铺今日收款汇总 | `get-earnings`，参数 `{}` |
| `order` | `cobolynk-aeb0cf7a@order=<order-number>` | 指定订单号的一笔订单 | `get-order`，参数 `{number: <订单号>}` |
| `product` | `cobolynk-aeb0cf7a@product=<product-id>` | 指定商品 ID 的一个商品 | `get-product`，参数 `{id: <商品 ID>}` |

- 对象地址在第一个 `@` 之后按 `类型=标识` 解析；标识使用 `encodeURIComponent` 编码，读取时解码。
- 已知订单号或商品 ID 时可直接 `resolve` 冷启动读取，不依赖之前的搜索、工具列表或会话。
- `earnings` 只接受 `today`，对应上游无参数读取今日收款的文档描述；其他期间或历史汇总没有证据支持，不实现。
- 商品详情中的规格、颜色、库存等由 `get-product` 原样返回，不在适配器内预取或二次组合。

### 搜索输入

- 搜索入口为 `gateway.search:cobolynk-aeb0cf7a`，查询词为必填业务输入。
- 搜索内部调用 `list-orders` 和 `list-products`，参数均为 `{}`，取回当前店铺可见的订单与商品后，在适配器内按关键词做本地筛选。
- 查询词按空白拆分为小写关键词，所有关键词都必须出现在该行 JSON 序列化文本中。
- `options.recallLimit` 控制候选数，默认 20，最大 50；订单候选优先占用名额，剩余名额给商品候选。
- 搜索只返回候选引用与单行摘要，不读取候选的完整详情；需要详情时由调用方再按引用调用 `resolve`。

## 输出

### `resolve`

返回：

```js
{
  type: "earnings" | "order" | "product",
  data: /* 上游返回的 structuredContent 或 JSON 文本解析结果，原样透传 */
}
```

- 地址格式错误、对象类型未知、编码无效或 `earnings` 不是 `today` 时抛出带 `OBJECT_INVALID_REF` 的错误。
- 上游无响应、工具返回 `isError`、返回内容无法解析为 JSON 时抛出带 `OBJECT_UPSTREAM_ERROR` 的错误。
- 需要登录但未提供有效凭据时，上游错误按读取失败抛出，不把错误伪造成业务对象。

### `engine.runtime.search`

成功时返回：

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    { ref: "cobolynk-aeb0cf7a@order=...", text: "订单 ... · {...}" },
    { ref: "cobolynk-aeb0cf7a@product=...", text: "商品 ... · {...}" }
  ]
}
```

失败时返回：

```js
{
  ok: false,
  latencyMs: 123,
  error: { kind: "api", message: "失败原因" }
}
```

- `text` 已压缩为单行，避免被搜索运行时拆成多个候选。
- 两个列表工具都失败时搜索整体失败；只有一个失败时仍返回另一个来源的命中结果。

## 上游工具与中间转换

| 私有配置键 `search.sources` | 上游工具 | 调用参数 | 用途与转换 |
| --- | --- | --- | --- |
| `cobolynk_aeb0cf7a_get_earnings` | `get-earnings` | `{}` | `resolve` 读取 `earnings` 对象，原样返回结果。 |
| `cobolynk_aeb0cf7a_list_orders` | `list-orders` | `{}` | 搜索订单候选；从响应数组或 `orders/items/results/rows/records/list/data` 数组字段取行，再取行内订单号生成引用。 |
| `cobolynk_aeb0cf7a_get_order` | `get-order` | `{number}` | `resolve` 按订单号读取单个订单。 |
| `cobolynk_aeb0cf7a_list_products` | `list-products` | `{}` | 搜索商品候选；从响应数组或 `products/items/results/rows/records/list/data` 数组字段取行，再取行内商品 ID 生成引用。 |
| `cobolynk_aeb0cf7a_get_product` | `get-product` | `{id}` | `resolve` 按商品 ID 读取单个商品。 |

标识字段的兼容顺序：

- 订单号：`number`、`orderNumber`、`order_number`、`orderNo`、`order_no`、`id`。
- 商品 ID：`id`、`productId`、`product_id`、`sku`。

若行内没有可用标识，该行不生成候选引用，避免产生不可解析的引用。适配器不把上游列表行直接冒充为可读取对象。

## 部署

1. 将四个文件按 ASG 0.6.2 扩展包结构放入部署目录。
2. 将 `gateway.yaml` 中的 `search` 片段与 `extensions` 片段并入网关配置，保留 `extensions` 键 `cobolynk-aeb0cf7a`。
3. 每个上游工具都绑定为一个独立的、`adapter_only: true` 的 MCP 源，五个源全部列入 `mcp_sources`。
4. 上游是远端 Streamable HTTP MCP，地址为 `https://mcp.cobolynk.com/mcp`，命令行为 `npx` 的本地启动方式不适用。

## 凭据要求

- Cobolynk 需要登录并选择允许助手访问的店铺；公开无凭据调用不在证据范围内。
- 网关通过环境变量 `COBOLYNK_TOKEN` 注入 `Authorization` 头。该环境变量的值应为网关要求的完整授权头值（通常为 `Bearer <access_token>`），不得把实际令牌写入仓库或 `gateway.yaml`。
- 上游登录采用 Cobolynk 账号授权；访问令牌可能过期，令牌获取、刷新、撤销及店铺绑定由网关或部署环境负责。
- 缺失、过期或角色无权读取时，上游工具会失败；适配器将失败作为错误返回，不降级为空数据。
- 不需要也不应提供写操作确认凭据；本适配器没有写工具。

## 未实测与限制

- **未实测**：当前材料没有可用 Cobolynk 凭据、公开测试店铺或真实工具调用记录，因此没有对远端端点、授权流程、真实响应结构、字段名和示例引用做联网验证。
- **示例引用**：`order=1001`、`product=1` 仅用于展示可解析的引用格式，不声称为某家真实店铺中存在的订单或商品；实际可用引用应以真实店铺返回或已知订单号、商品 ID 为准。`earnings=today` 是业务选择值，不依赖具体店铺 ID。
- **参数名依据**：材料只给出了工具名和自然语言说明。`get-order` 的 `number`、`get-product` 的 `id` 按“按订单号读取”“使用商品 ID”的说明推断；列表工具和 `get-earnings` 按文档中无额外参数的用法传 `{}`。若上游实际 Schema 使用其他参数名，需要以真实 Schema 调整 `resolveOrder`、`resolveProduct` 或对应调用，不应在运行时盲试多个参数名。
- **响应结构依据**：材料没有给出 JSON Schema。适配器支持直接数组和若干常见数组包装字段，搜索按整行 JSON 本地匹配；若真实响应使用其他包装层、分页游标或不同标识字段，需要按真实响应补充映射。
- **分页**：材料没有给出 `list-orders`、`list-products` 的分页参数或游标契约，因此没有伪造翻页参数，也没有返回 `links.next/prev`；搜索结果只对已返回的列表行做本地截断。
- **未实现的上游读取**：`get-home`、`get-deliveries`、`list-automations`、`get-automation` 不在本包声明的三个业务对象内，未实现，也不预取。若后续需要，应作为独立对象或扩展能力按真实 Schema 增加。
- **未实现的上游写入**：确认订单、打包、发货、送达、添加备注、取消订单、改价、改库存、改商品、自动化创建/修改/运行等均未实现。
- **搜索范围**：搜索结果只覆盖当前授权店铺的订单和商品；不跨店铺，不做币种换算、金额计算、库存阈值判断或导出，这些由 Agent 在取得候选和对象后自行处理。
- **错误区分**：适配器只区分引用格式错误和上游读取错误；上游若以文本或特定错误码区分未登录、无权限、不存在，当前统一作为上游读取失败上报，除非真实响应提供稳定字段可供进一步映射。
