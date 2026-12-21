# Mercoa 账单与交易适配器

- 适配器 ID：`mercoa-by-usefulapi-2542150c`
- 平台身份：Mercoa，经 usefulapi 托管 MCP（`io.usefulapi/mercoa`，版本 `1.41.1`）
- 上游地址：`https://mercoa.usefulapi.io/mcp`，Streamable HTTP
- 适配器身份与平台身份分开；网关和引用统一使用适配器 ID。

## 业务对象

| 类型 | 业务含义 | 引用格式 | 上游读取工具 |
|---|---|---|---|
| `bill` | Mercoa 应付/应收账单，即上游发票对象 | `mercoa-by-usefulapi-2542150c@bill=<invoiceId>` | `mercoa_get_invoice` |
| `transaction` | Mercoa 交易对象 | `mercoa-by-usefulapi-2542150c@transaction=<transactionId>` | `mercoa_get_transaction` |

`<invoiceId>` 与 `<transactionId>` 只接受由字母、数字以及 `.`、`_`、`~`、`-` 组成、长度不超过 128 的标识，示例采用 UUID 形式。已知引用可直接冷启动读取，不依赖搜索结果、工具列表或会话状态。

## 业务输入

- `bill=<invoiceId>`：按发票 ID 直接读取一个账单对象。
- `transaction=<transactionId>`：按交易 ID 直接读取一个交易对象。

地址不合法时返回错误码 `OBJECT_INVALID_REF`。调用者不需要先获取任何内部 ID；引用中的 ID 就是上游读取工具使用的对象标识。

## 业务输出

- 成功时返回 `{ "type": "bill" | "transaction", "data": { ... } }`，其中 `data` 是上游返回的账单或交易对象，且其字符串字段 `id` 必须与引用中的 ID 一致。
- 当前材料未提供账单与交易之间的可验证关联字段或关联读取参数，因此不生成 `links`，也不预取关联对象。
- 上游返回 401/403、要求登录或提示凭据无效时抛出 `OBJECT_AUTH_REQUIRED`。
- 上游提示对象不存在或返回 404 时抛出 `OBJECT_NOT_FOUND`。
- 上游网络错误、工具错误或其他失败抛出 `UPSTREAM_ERROR`。
- 上游响应无法解析为对象、缺少 `id` 或 `id` 与请求不一致时抛出 `UPSTREAM_INVALID_RESPONSE`。

## 上游工具与中间转换

仅使用只读工具：

1. `bill` 调用 `mercoa_get_invoice`，参数键为 `invoiceId`。
2. `transaction` 调用 `mercoa_get_transaction`，参数键为 `transactionId`。

`index.mjs` 完成以下转换与校验：

- 解析并校验 `bill=` / `transaction=` 地址；
- 将引用中的对象 ID 映射为对应上游工具的读取参数；
- 优先读取 MCP 结果的 `structuredContent`，否则解析 `content` 中的文本 JSON；
- 若响应外层包含同名 `invoice` 或 `transaction` 对象则解包，否则直接使用响应；
- 校验返回对象及其 `id` 与请求 ID 一致；
- 把上游错误分类为授权、未找到或一般上游错误。

未使用写入类工具、订阅/用量类元工具，也没有把上游工具逐个暴露为业务能力。

## 搜索能力说明

材料只列出了 `mercoa_find_invoices`、`mercoa_find_transactions` 等工具名称与“Find”描述，没有给出查询参数、过滤条件、分页或返回结构，无法据此证明存在稳定的关键字搜索接口，因此本版本不声明 `provides: ["search"]`，也不导出搜索运行时。当前只提供按已知引用直接读取对象的能力。

## 部署

1. 将本包中的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. 在网关中合并 `gateway.yaml`：为 `mercoa_get_invoice` 与 `mercoa_get_transaction` 各绑定一个私有 `adapter_only` 实例，并让扩展键严格使用 `mercoa-by-usefulapi-2542150c`。
3. 上游使用远端 Streamable HTTP，不需要本地 npm 进程；`timeout_ms` 为 30000。
4. 网关加载 manifest 后，应能解析 `bill` 与 `transaction` 两类引用。

## 凭据要求

- 该托管 MCP 使用 OAuth 登录，首次连接时由 usefulapi 页面要求输入并校验 Mercoa API key；该 key 按用户保存，不应写入仓库或 `gateway.yaml`。
- 上游文档明确要求不要在客户端配置中自行添加 `Authorization` 头或 API key，因此 `gateway.yaml` 没有写死密钥或 `env:` 头。
- 网关部署环境必须具备完成该 OAuth 连接的方式，并且连接用户需有有效 Mercoa API key 及对应数据访问权限；否则读取会返回 `OBJECT_AUTH_REQUIRED`。
- 该服务没有无凭据可读取的公开数据示例，所有示例引用均需在已授权且目标对象存在的账户中读取。

## 未实测情况

- 本次没有可用的 Mercoa API key，未实际调用 `https://mercoa.usefulapi.io/mcp`，未验证线上响应结构。
- 材料中的工具清单没有提供输入 Schema；`invoiceId`、`transactionId` 参数键以及 `get_*` 返回对象顶层包含字符串 `id` 的行为是按上游工具命名与对象读取语义实现，尚未通过真实调用或完整 Schema 核对。
- manifest 中的 UUID 仅用于展示可直接解析的引用格式；不保证这些 ID 在任意 Mercoa 账户中存在。
- 若真实上游使用不同的参数键或返回包装结构，需要依据补充的 Schema 或实测响应调整实现，而不能把失败结果当作业务对象。
