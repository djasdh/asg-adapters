# Fulfillbot 中国采购与履约适配器

## 定位

本扩展只暴露只读业务能力：查询 Fulfillbot 服务概览、估算运输渠道、检索帮助中心，以及读取账户下的采购请求、报价、采购订单、产品、库存、代发订单、货件、钱包和钱包流水。不暴露创建、修改、取消、确认、接受、下单等写操作，也不把上游 35 个工具逐个照搬。

上游为托管 MCP 服务 `https://api.fulfillbot.com/mcp`，采用 Streamable HTTP。公开工具无需账户；账户工具需要有效的 Fulfillbot 账户及具备相应只读权限的 API Key。

## 业务能力与上游对应

### 无需账户

- 服务概览
  - 业务输入：无。
  - 地址：`<adapterId>@overview`。
  - 输出：`overview` 对象，内容为上游返回的服务说明原文。
  - 上游工具：`get_fulfillbot_overview`。
- 运输估算
  - 业务输入：`country` 两位国家代码、`weightKg` 正数重量，均在地址查询参数中给出。
  - 地址：`<adapterId>@shipping?country=US&weightKg=1`。
  - 输出：`shipping_estimate` 对象，`data` 为上游估算结果，运输渠道行内保留在对象中，不虚构单独渠道地址。
  - 上游工具：`estimate_shipping_options`。
  - 转换：把 `country` 转成大写并校验为两位字母，把 `weightKg` 转为数字后以 `countryCode`、`weightKg` 调用上游。
- 帮助中心检索
  - 业务输入：地址查询参数 `query`。
  - 地址：`<adapterId>@help?query=关键词`。
  - 输出：`help` 集合，`data.items` 为文章引用记录；每条记录含 `ref` 与单行 `text`。
  - 上游工具：`search_help_center`。
  - 转换：以 `query` 调用上游；从返回的文章列表中提取标题、摘要或链接组成单行文本；文章引用地址用文章标题作为新查询词，以便冷启动再次读取。搜索入口使用同一转换，返回同样可读取的文章引用。

### 需要账户

以下对象地址不带标识时读取集合，带 `=<id>` 时读取指定对象。集合只返回引用记录，不返回完整对象；调用者再按 `ref` 读取详情。

- 采购与补货请求：集合地址 `@request`，详情地址 `@request=<id>`；上游 `list_requests`、`get_request`；输出类型 `sourcing_request`。
- 报价：集合地址 `@quote`，详情地址 `@quote=<id>`；上游 `list_quotes`、`get_quote`；输出类型 `quote`。
- 采购订单：集合地址 `@purchase_order`，详情地址 `@purchase_order=<id>`；上游 `list_purchase_orders`、`get_purchase_order`；输出类型 `purchase_order`。
- 产品：集合地址 `@product`，详情地址 `@product=<id>`；上游 `list_products`、`get_product`；输出类型 `product`。
- 库存：地址 `@inventory`；上游 `list_inventory`；输出类型 `inventory`，库存记录行内放在 `data.items`，因为没有独立的库存单条读取工具。
- 代发订单：集合地址 `@order`，详情地址 `@order=<id>`；上游 `list_orders`、`get_order`；输出类型 `dropshipping_order`。
- 货件：集合地址 `@shipment`，详情地址 `@shipment=<id>`；上游 `list_shipments`、`get_shipment`；输出类型 `shipment`。
- 钱包余额：地址 `@wallet`；上游 `get_wallet`；输出类型 `wallet`。
- 钱包流水：地址 `@wallet-ledger`；上游 `list_wallet_ledger`；输出类型 `wallet_ledger`，流水行内放在 `data.items`。

中间转换说明：

- 集合读取从上游列表响应中定位数组，支持直接数组以及 `items`、`results`、`data` 等常见承载字段；每一项必须有 `id` 或对应资源标识字段，否则报错而不是返回不可解析引用。
- 详情地址中的标识会先做 URL 解码，再以 `{id: 标识}` 调用对应 `get_*` 工具。
- 所有返回内容只有在成功解析上游结构化结果或 JSON 文本后才交付；错误文本不会被当成业务对象。
- 上游工具报错时，按错误文本区分 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 与 `UPSTREAM_ERROR`。未知地址或无效参数返回 `OBJECT_INVALID_REF`。

## 搜索入口

搜索入口 `gateway.search:fulfillbot-help` 只做帮助中心检索。输入为查询字符串，可选使用 `recallLimit` 作为返回条数上限；每条结果为可继续按 `ref` 读取的 `help` 引用，文本中保留标题、摘要或链接。上游失败时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一扩展目录，由网关加载。`gateway.yaml` 已为每个实际使用的上游工具绑定一个私有 MCP 源，并在 `extensions.fulfillbot-china-sourcing-dropshippi-3bfb8217.mcp_sources` 中列出全部源。公开工具源不附带认证头；账户工具源通过环境变量引用认证头。

## 凭据与权限

- 公开能力 `overview`、`shipping`、`help` 与帮助搜索无需凭据。
- 账户能力需要设置环境变量 `FULFILLBOT_API_KEY`，其值为 Fulfillbot 门户 **Settings → API access** 中生成的 API Key。`gateway.yaml` 只写入 `Bearer` 形式的 `env:FULFILLBOT_API_KEY` 占位引用，不包含实际密钥。
- API Key 的访问范围决定上游可见工具；读取本适配器所用的账户数据至少需要文档列出的相应只读权限，例如 `requests:read`、`quotes:read`、`purchase_orders:read`、`catalog:read`、`orders:read`、`shipments:read`、`wallet:read`。若上游隐藏工具、拒绝访问或返回认证错误，适配器会返回 `OBJECT_AUTH_REQUIRED`。
- 适配器不包含任何写工具，因此不会触发下单、接受报价、取消请求、确认货件或钱包扣款。

## 未实测与限制

- 本包依据公开仓库中的 README、SKILL.md、插件配置和 MCP 注册信息编写，未在真实网关上执行，也未使用真实账户或凭据测试。
- 材料列出了工具名称和用途，但没有提供上游工具的完整输入 JSON Schema。列表工具按无参数调用；`get_*` 按 `{id}` 调用；`search_help_center` 按 `{query}` 调用；`estimate_shipping_options` 按 `{countryCode, weightKg}` 调用。这些参数名和响应字段是依据现有文档与工具命名作出的实现假设，若上游实际 Schema 不同需要按实际响应调整。
- 文档没有给出分页游标字段，因此集合只返回上游该次列表调用实际返回的数组，不构造未经验证的 `links.next` 或 `links.prev`，也不猜测游标参数。
- 帮助文章引用使用“按标题再检索”的方式实现冷启动读取；若上游标题不能稳定命中同一文章，需要上游提供独立文章读取能力后再改为稳定标识。
- 账户数据是否成功读取取决于部署环境是否设置了有效 `FULFILLBOT_API_KEY`，以及该 Key 的只读权限；公开示例不依赖账户。
