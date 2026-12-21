# shopsbuilder-ai-store-builder-16bc03e6

ShopsBuilder MCP 的只读适配器。它把上游 MCP 工具封装为商店、商品、订单和库存四类对象读取能力。

## 能力边界

- 仅通过 `ctx.mcp.call` 只读调用上游 MCP。
- 不创建、修改、发布、删除商店数据，也不调用 `select_store`。
- 不提供搜索能力：上游材料只列出了列表和读取工具，没有可验证的搜索工具或搜索参数，因此 `provides` 为空，不导出 search engine。
- 不保存会话、缓存或上一次读取结果。
- 不实现 OAuth 登录流程。上游要求使用 ShopsBuilder 账号 OAuth 登录，调用前必须由具备 OAuth 能力的网关或客户端完成授权。
- 所有地址均可冷启动解析；`product`、`order` 的单项读取会在适配器内部重新调用列表工具并按 ID 筛选，不依赖调用者先读取列表。

## 业务输入与输出

地址格式为：

```text
shopsbuilder-ai-store-builder-16bc03e6@<type>=<selector>
```

### store

- 业务输入：
  - `store=list`：列出当前授权账号可访问的商店。
  - `store=current`：读取上游当前选中的商店。
  - `store=<数字 ID>`：按 `list_stores` 返回的数字 `id` 读取一个商店。
- 业务输出：
  - `list` 返回 `data.items`，每项为 `{ref, text}` 商店引用，不内嵌完整商店记录。
  - `current` 或按 ID 读取返回商店对象，并附带 `links.products`、`links.orders`、`links.inventory`。
- 上游工具：`list_stores`、`current_store`。
- 中间转换：
  - 从 `list_stores` 返回的数组或包含 `stores` / `items` 的对象中取出商店记录。
  - 使用记录的 `id` 生成 `store=<id>` 引用；缺少可用 ID 时使整页失败，避免生成不可解析引用。
  - `store=<id>` 在 `list_stores` 结果中精确匹配 ID；找不到时返回 `OBJECT_NOT_FOUND`。
  - `store=current` 直接返回 `current_store` 的对象结果。

### product

- 业务输入：
  - `product=page`：读取当前商店的一页商品引用。
  - `product=<商品 ID>`：读取当前商店的单个商品。
- 业务输出：
  - `page` 返回 `data.items`，每项为 `{ref, text}` 商品引用；调用者再按引用读取单个商品。
  - 单项返回完整商品记录。
- 上游工具：`products`。
- 中间转换：
  - 调用 `products`，兼容响应直接为数组或包含 `products` / `items` 数组的对象。
  - 从商品记录读取 `id`，缺失时尝试 `product_id`；使用该值生成 `product=<编码后的 ID>` 引用。
  - 单项读取在 `products` 结果中按同一 ID 精确匹配；不猜测其他接口参数，不取近似项。

### order

- 业务输入：
  - `order=page`：读取当前商店的最近订单引用列表。
  - `order=<订单 ID>`：读取当前商店的单个最近订单。
- 业务输出：
  - `page` 返回 `data.items`，每项为 `{ref, text}` 订单引用。
  - 单项返回完整订单记录。
- 上游工具：`orders`。
- 中间转换：
  - 调用 `orders`，兼容响应直接为数组或包含 `orders` / `items` 数组的对象。
  - 从订单记录读取 `id`，缺失时尝试 `order_id`；使用该值生成 `order=<编码后的 ID>` 引用。
  - 单项读取在 `orders` 结果中按同一 ID 精确匹配；上游材料只保证该工具用于最近订单，因此不在最近结果中的历史订单会返回 `OBJECT_NOT_FOUND`。

### inventory

- 业务输入：`inventory=current`，读取当前商店的库存与补货评估。
- 业务输出：`restock_assessment` 返回的对象，保留上游字段，例如 `history.weakEvidence`、库存状态、`suggestedRestock` 和 `restockPlan`。
- 上游工具：`restock_assessment`。
- 中间转换：仅校验结果为非空对象，不重新计算补货建议，不伪造预测值。

## 上游工具与适配器绑定

| 上游工具 | gateway.yaml 中的 source | 用途 |
| --- | --- | --- |
| `list_stores` | `shopsbuilder_list_stores` | 商店列表、按 ID 定位商店 |
| `current_store` | `shopsbuilder_current_store` | 读取当前选中的商店 |
| `products` | `shopsbuilder_products` | 商品分页引用与单项查找 |
| `orders` | `shopsbuilder_orders` | 订单分页引用与单项查找 |
| `restock_assessment` | `shopsbuilder_restock_assessment` | 库存与补货评估 |

## 错误处理

- `OBJECT_INVALID_REF`：地址为空、缺少类型或选择器、类型未知、选择器编码无效、`inventory` 不是 `current`。
- `OBJECT_NOT_FOUND`：商店、商品或订单 ID 未出现在上游返回的对应列表中。
- `OBJECT_AUTH_REQUIRED`：上游错误文本包含 OAuth、未授权、未登录或 401 等特征。
- `UPSTREAM_ERROR`：其他上游工具错误。
- `UPSTREAM_INVALID_RESPONSE`：上游没有返回可解析内容，或结果不是预期对象/列表结构，或列表记录缺少可用于生成引用的 ID。

## 部署与凭据要求

- 上游地址：`https://mcp.shopsbuilder.app/mcp`，传输方式为 Streamable HTTP。
- `gateway.yaml` 中五个工具分别绑定为独立的 `adapter_only` MCP source，全部列入扩展 `shopsbuilder-ai-store-builder-16bc03e6` 的 `mcp_sources`。
- 上游是托管服务，不需要安装 npm 包，也不需要本地命令启动。
- 上游文档明确要求使用 ShopsBuilder 账号进行 OAuth 登录，并且说明不要添加 API key 或 `Authorization` 头。因此本包不包含任何凭据或自定义认证头。
- 部署环境中的网关必须能够完成或复用 ShopsBuilder 的 OAuth MCP 授权，并让 `ctx.mcp.call` 使用已授权的上游会话。若网关只能配置静态请求头而不能处理 OAuth，本适配器无法自行完成登录。
- 上游工具会操作当前选中的商店。`store=list` 不要求已选中商店；`product`、`order`、`inventory` 以及 `store=current` 通常要求账号下已有选中的商店。按上游技能说明，只有一个商店时会自动选中；多个商店时需要先由外部完成选择。适配器不调用 `select_store`，以免把读取操作变成状态修改。
- 单个商店 ID 示例使用真实格式 `<id>`，但具体 ID 取决于账号；为避免伪造 ID，manifest 的示例只使用可直接执行的 `store=list`、`product=page`、`order=page` 和 `inventory=current`。

## 未实测说明

本包仅依据提供的 README、技能文档和仓库材料编写，未连接真实 ShopsBuilder 服务，也未完成真实 OAuth 授权测试。

- 材料确认了工具名称、商店 `id` 与 `storefrontUrl`、`channels` 的 `id`/`slug`、`restock_assessment` 的部分输出字段，以及 `products`、`orders` 的只读用途。
- 材料没有提供相关工具完整的 JSON Schema 或真实响应样例。实现因此对列表响应的常见包装形式（直接数组、以工具名命名的数组、`items` 数组）做了有限兼容；若真实服务使用其他包装结构，会返回 `UPSTREAM_INVALID_RESPONSE`，需要按实际响应调整解析。
- 商品和订单的单项 ID 字段按 `id` 读取，并分别回退到 `product_id`、`order_id`。若真实响应使用其他字段名，列表页会因无法生成可解析引用而失败，而不会伪造 ID。
- `restock_assessment` 仅做对象级校验，未基于真实返回值验证所有字段。
- 所有示例的实际可读性取决于有效 OAuth 授权、账号下存在商店，以及当前是否已选中商店。
