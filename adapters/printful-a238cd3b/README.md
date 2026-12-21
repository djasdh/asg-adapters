# Printful ASG 适配器 `printful-a238cd3b`

本扩展包只暴露业务对象读取与商品候选搜索，不把上游的写操作或其他原生工具逐个照搬为业务能力。所有上游访问均通过 `ctx.mcp.call` 只读调用完成。

## 业务输入与输出

### `product`

- 地址：`printful-a238cd3b@product=<id>`
- 输入：Printful 目录商品数字 ID，例如 `printful-a238cd3b@product=71`。
- 输出：`{ type: "product", data }`，`data` 为目录商品读取结果，通常包含 `product` 与 `variants`，保留价格、印刷区域和库存等上游字段。
- 上游工具：`printful_get_catalog_product`，参数 `{ "id": <number> }`。
- 中间转换：解析 MCP 返回的 JSON 文本；若响应被上游服务包裹为 `{"truncated": ..., "data": ...}`，先取出 `data`；再取 Printful 外层 `result`。数字 ID 转为整数。上游不存在时映射为 `OBJECT_NOT_FOUND`。

### `order`

- 地址：`printful-a238cd3b@order=<id>[?store=<store_id>]`
- 输入：
  - `<id>`：Printful 数字订单 ID，或以 `@` 开头的商户外部订单 ID，例如工具说明中的 `@my-order-123`。
  - 可选 `store`：门店数字 ID，用于账户级令牌需要指定门店的情况；门店级令牌可以省略。
- 示例：`printful-a238cd3b@order=@my-order-123`
- 输出：`{ type: "order", data, links? }`。`data` 为订单详情。若返回数据含合法 `store_id`，附带 `links.store` 指向 `printful-a238cd3b@store=<store_id>`；不会预取门店。
- 上游工具：`printful_get_order`，参数 `{ "id": <订单 ID 或外部 ID>, "x_pf_store_id"?: "<门店 ID>" }`。
- 中间转换：拆分 `order=` 后的查询串，只接受 `store` 参数；数字订单 ID 尽量转为整数，外部 ID 保留字符串并传给上游；`store` 转为上游的 `x_pf_store_id`。未知或重复参数返回 `OBJECT_INVALID_REF`。

### `store`

- 地址：`printful-a238cd3b@store=<id>`
- 输入：门店数字 ID，例如 `printful-a238cd3b@store=1`。
- 输出：`{ type: "store", data }`，`data` 为匹配到的单个门店对象。
- 上游工具：`printful_get_stores`，无参数，随后在返回的门店列表中按 `id` 精确匹配。
- 中间转换：只接受唯一精确匹配；找不到或匹配不唯一时返回 `OBJECT_NOT_FOUND`，不取近似项或首项。

### 搜索 `gateway.search:printful-a238cd3b`

- 输入：`query` 为空白分隔的关键词；`options.recallLimit` 控制最多返回条数，默认 10，最大 50。空查询返回失败。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每个候选的 `ref` 为 `printful-a238cd3b@product=<id>`，可直接交给 `resolve` 冷启动读取。失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 上游工具：`printful_list_catalog_products`，参数 `{}`。
- 中间转换：读取目录商品列表，在适配器内按 `title`、`brand`、`model`、`type`、`description` 做大小写不敏感的全关键词包含过滤，并生成单行文本候选。商品 `id` 必须是正整数才会生成引用。

## 上游工具与本地绑定

| 上游原生工具 | 用途 | 网关绑定键 |
|---|---|---|
| `printful_get_stores` | 读取门店列表并按 ID 精确解析门店对象 | `printful_a238cd3b_get_stores` |
| `printful_list_catalog_products` | 读取目录商品列表供搜索过滤 | `printful_a238cd3b_list_catalog_products` |
| `printful_get_catalog_product` | 读取单个目录商品 | `printful_a238cd3b_get_catalog_product` |
| `printful_get_order` | 读取单个订单 | `printful_a238cd3b_get_order` |

四个绑定均指向 `https://mcp.shipofficial.dev/printful/mcp`，并单独声明 `adapter_only: true`。仅使用只读工具，不启用写工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 作为扩展包部署到 ASG 网关，并合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 配置。
2. 为网关进程设置环境变量 `PRINTFUL_API_TOKEN`，其值为 Printful API 令牌。`gateway.yaml` 通过 `X-Upstream-Printful-Api-Token: "env:PRINTFUL_API_TOKEN"` 引用该环境变量，不在文件中保存实际令牌。
3. 网关会根据 `extensions.printful-a238cd3b.mcp_sources` 只暴露上述四个私有上游绑定，并由适配器对外提供 `product`、`order`、`store` 对象与一个搜索入口。

## 凭据与权限要求

- 所有能力都需要上游 Printful API 令牌。证据中的托管 MCP 明确要求请求头 `X-Upstream-Printful-Api-Token`，因此本适配器不提供无凭据可成功读取的示例。
- 使用账户级令牌读取订单时，若账户下有多个门店，应通过 `?store=<store_id>` 传入门店 ID；也可以通过读取门店对象获得 ID。门店级令牌通常不需要该参数。
- 写操作、确认订单、取消订单等不在本扩展包范围内。

## 未实测与限制

- 当前环境没有可用的 Printful 令牌，因此未对真实上游执行联调；实现依据为所提供的 `tools.json`、生成的服务器运行时代码、注册表元数据和工具描述。对象示例中的 ID 用于展示可解析地址格式，实际读取取决于对应账户或目录中是否存在该对象。
- `printful_list_catalog_products` 没有文本搜索参数，搜索是在适配器内对上游返回的商品列表做过滤。
- 所提供运行时会对列表按 `max_items` 截断，并对超大响应进行包裹或压缩。因此搜索只覆盖上游这一次调用实际返回的商品子集，可能不是完整目录；需要完整目录时应按已知商品 ID 读取或由上游扩展分页后再检索。
- `printful_get_stores` 没有单店读取接口，门店对象通过列表精确匹配得到；若上游截断列表，超出部分无法解析。
- `options.signal` 由网关运行时负责取消；适配器未额外向上游 MCP 调用传递取消信号。
