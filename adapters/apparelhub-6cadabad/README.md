# apparelhub-6cadabad

ApparelHub 的只读业务适配器。对外只暴露三类业务对象和一次商品搜索，不把上游工具逐个包装成能力，也不提供设计、建品、改价、同步、归档、删除等写操作。

## 业务输入与输出

### 1. `store` 店铺

- 输入引用：`apparelhub-6cadabad@store=<百分比编码的店铺名>`
- 业务输入：账户内唯一的店铺名，例如 `store=Default`。调用者不需要提供 `store_uuid`。
- 上游读取：`list_my_stores`。
- 中间转换：从返回的店铺列表中按店铺名精确匹配（忽略首尾空白和大小写）；没有匹配返回 `OBJECT_NOT_FOUND`，多个匹配返回 `OBJECT_AMBIGUOUS_REF`，不会取首项。输出时统一补齐 `uuid`、`store_uuid`、`name`。
- 输出：`{ type: "store", data: <店铺记录> }`。

### 2. `product` 商品

- 输入引用：`apparelhub-6cadabad@product=<UUID或百分比编码的精确商品名>`
- 业务输入：商品 UUID，或账户内唯一的精确商品名。调用者不需要先搜索再拼 UUID；已知商品名也可直接冷启动。
- 上游读取：
  1. 名称输入先调用 `where_its_listed`，以 `q=<商品名>` 获取候选行，仅保留 `kind === "product"` 且名称精确相等的记录，并去重商品 UUID；零个返回 `OBJECT_NOT_FOUND`，多个返回 `OBJECT_AMBIGUOUS_REF`。
  2. 获得 UUID 后调用 `api_get`，`path = "product/<uuid>"`，读取完整商品对象。
- 中间转换：`api_get` 的 `{ok, method, path, data}` 包装会被解包；若 `data` 内还有 `product` 包装也会取出。非对象或缺少可用标识时按上游错误处理。
- 输出：`{ type: "product", data: <商品对象> }`。

### 3. `channel` 销售渠道

- 输入引用：`apparelhub-6cadabad@channel=<百分比编码的店铺名>/<百分比编码的销售渠道名>[/<integration_uuid>]`
- 业务输入：店铺名与销售渠道名；同一店铺、同一渠道存在多个集成时，再由适配器生成的第三段 `integration_uuid` 消歧。调用者不需要先查集成 ID。
- 上游读取：
  1. 调用 `where_its_listed`（`limit: 1`），只使用其 `storefronts` 部分获取全账户的店铺前台连接关系，不读取商品行。
  2. 在 `storefronts[].provider` 与店铺名上做精确匹配，并从 `stores[]` 取得 `store_uuid` 与 `integration_uuid`；零个返回 `OBJECT_NOT_FOUND`，多个返回 `OBJECT_AMBIGUOUS_REF`。
  3. 调用 `describe_listing_attributes`，传入 `store_uuid` 与 `integration_uuid`，不传 `product_uuid`，读取渠道级（店铺范围）的 listing attributes 配置。
- 中间转换：把店铺、集成、storefront 的公开链接信息与 listing attributes 响应组合为一个渠道对象。
- 输出：`{ type: "channel", data: <渠道对象>, links: { store: { ref, text } } }`。`links.store` 是可再次解析的店铺引用；不预取关联商品。
- 该对象表达“渠道及其渠道级属性配置”。单商品的渠道属性属于商品读取范围，不作为本对象的隐藏预取。

### 4. 搜索 `gateway.search:apparelhub-6cadabad`

- 引擎身份：`group = "gateway.search"`，`name = "apparelhub-6cadabad"`，`id = "gateway.search:apparelhub-6cadabad"`，与 manifest 一致。
- 查询输入：`query`（必填、非空字符串），以及运行时提供的 `options.recallLimit`（未提供时取 20，并限制在 1–100）。
- 上游读取：`where_its_listed`，参数 `q = query`，`limit` 取召回量的至多两倍且不超过 200，`offset = 0`。
- 中间转换：只保留 `kind === "product"` 的行；按商品 UUID 去重；每行生成单行 `text`，包含商品名、上架店铺名和是否已有订单；结果引用为 `apparelhub-6cadabad@product=<uuid>`。不返回上游 `tracked` 外部商品行，避免生成不可由 `product` 解析的引用。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与必要转换

网关绑定以下四个上游工具，全部为只读：

- `list_my_stores`：店铺名称到店铺对象。
- `where_its_listed`：商品关键词候选、精确商品名到 UUID 的解析，以及销售渠道所需的 storefront/店铺/集成关系发现。
- `describe_listing_attributes`：读取某个店铺渠道的店铺级 listing attributes。
- `api_get`：仅用于 `GET product/<uuid>` 读取商品详情。

所有调用都通过 `ctx.mcp.call`。上游文本/结构化结果会被解析为 JSON；`isError` 或异常会转为适配器错误。认证类错误映射为 `OBJECT_AUTH_REQUIRED`，明确的不存在类错误映射为 `OBJECT_NOT_FOUND`，其他上游失败映射为 `OBJECT_UPSTREAM`。对象定位必须唯一，找不到或不唯一时停止。

## 部署

- 网关片段见 `gateway.yaml`，扩展键严格为 `apparelhub-6cadabad`。
- 上游以固定 npm 包启动：`npx -y @apparelhub/mcp-server@0.32.0`，传输为 stdio。
- 运行环境需要 Node.js/`npx` 和网关注入的环境变量 `APPARELHUB_API_KEY`；YAML 中只写 `env:APPARELHUB_API_KEY` 占位，不包含实际凭据。
- 每个上游工具单独绑定一个私有 `adapter_only` 实例，全部列入同一扩展的 `mcp_sources`；它们不是对外对象工具。

## 凭据要求

- 需要 ApparelHub Agent API key，在 <https://apparelhub.ai/developer/api-keys> 创建，并以 `APPARELHUB_API_KEY` 提供给上游进程。
- 没有 API key 时上游会返回 `auth_required`；本适配器会映射为 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok: false`。不存在无需凭据即可读取的实际业务示例，因此未提供匿名示例。
- 凭据只作用于 ApparelHub MCP 进程；适配器自身不读取、不记录、不输出密钥。

## 未实测情况与注意事项

- 交付时没有 ApparelHub API key，也没有可访问的真实账户，因此未对真实上游做联网实测；实现依据是给定的上游源码与工具 Schema。
- Manifest 中的 examples 采用业务名地址格式示例，便于直接展示输入形态；实际能否读取取决于目标账户是否存在同名店铺、商品或渠道。搜索返回的 `product` 引用使用该账户真实商品 UUID，不依赖示例名称。
- `api_get` 读取 `product/<uuid>` 的完整响应形状未在真实账户上核验；实现只做保守的 `{product}` 解包和对象校验，若真实接口有额外包装或不同字段，会以 `OBJECT_UPSTREAM` 暴露而不是伪造数据。
- `channel` 的集成发现依赖 `where_its_listed` 的 `storefronts` 仍包含已连接但暂无商品行的店铺连接；若真实账户只返回有商品行的连接，可能得到 `OBJECT_NOT_FOUND`，应以真实账户复核。
- 所有示例和字段均来自上游文档/源码证据，没有使用实际凭据；未测试特定账户的权限、限流、套餐限制以及跨工作区读取行为。
