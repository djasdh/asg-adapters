# Gold Standard Analytics 单源适配器

- 适配器 ID：`gold-standard-analytics-f214274e`
- 上游平台：Gold Standard Analytics 远程 MCP，`https://www.goldstandardanalytics.com/api/mcp`
- 传输：Streamable HTTP
- 适配器只读调用 `gsa.catalog.list`、`gsa.order.get`、`gsa.order.list`
- 不修改、不创建、不取消订单，也不调用任何支付或退款工具

## 业务对象与输入

### 1. `price`：检测项目、套餐与价目目录切片

业务输入是类别和/或关键词，例如：

- `gold-standard-analytics-f214274e@price=category=Supplements`
- `gold-standard-analytics-f214274e@price=query=purity`
- `gold-standard-analytics-f214274e@price=category=Supplements&query=purity`

`category` 与 `query` 会原样作为 `gsa.catalog.list` 的筛选参数，并请求 `include: ["categories","compounds","tests","bundles","sample_requirements"]`。读取结果保留上游返回的目录结构，不计算价格、不猜测项目名称。

上游目录没有可识别条目时抛出 `OBJECT_NOT_FOUND`；上游鉴权失败时抛出 `OBJECT_AUTH_REQUIRED`。

### 2. `order`：单个检测订单

业务输入是订单号、客户参考号或上游可接受的 `reference`：

- `gold-standard-analytics-f214274e@order=reference=<订单参考号>`

适配器直接调用 `gsa.order.get`，参数为 `{ "reference": "<订单参考号>" }`。不需要先调用搜索或订单列表。返回上游订单对象，不预取发票、物流、样本或证书。

需要 `orders:read` 权限。清单中的 `GSA-000000` 只是格式示例，不是真实订单号。

### 3. `collection`：最近订单集合

业务输入固定为：

- `gold-standard-analytics-f214274e@orders=scope=recent`

适配器调用 `gsa.order.list`（不传未在文档中确认的分页参数），从返回的订单数组提取可定位字段，生成 `order` 引用记录。每条记录包含 `ref` 与单行摘要。订单列表为空时返回空 `items`；缺少订单数组或订单条目缺少可定位字段时抛错。

## 搜索能力

- 搜索入口：`gateway.search:gold-standard-analytics-f214274e`
- 运行时 `name`：`gold-standard-analytics-f214274e`
- `id` 与 `name` 严格一致
- 搜索实际调用 `gsa.catalog.list`，参数为 `{ "query": "<查询>", "include": [...] }`
- 从返回的命名目录条目生成 `price` 引用；每条候选文本为单行，包含条目名、可见价格和类别
- 没有可提取的命名条目时，返回一个指向 `price=query=<查询>` 的目录页引用，读取该引用仍会真实调用上游
- 上游失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`

## 上游工具与中间转换

| 能力 | 上游工具 | 中间转换 |
| --- | --- | --- |
| 搜索检测项目与价格 | `gsa.catalog.list` | 将搜索词映射为 `query`，从命名条目生成 `price` 引用 |
| 读取价目目录切片 | `gsa.catalog.list` | 将 `price=` 后的参数解析为 `category` 和 `query` |
| 读取单个订单 | `gsa.order.get` | 将 `order=reference=...` 解析为 `{ reference }` |
| 读取最近订单集合 | `gsa.order.list` | 从订单数组提取 `reference`、订单号或 id，生成 `order` 引用 |

所有读取都通过 `ctx.mcp.call` 完成。错误文本包含鉴权、权限、401 或 403 特征时映射为 `OBJECT_AUTH_REQUIRED`；工具错误不会伪装成业务对象。

## 未实现的对象

任务给出的对象清单包含 `music-track`，但上游证据显示该服务是分析检测实验室，提供检测目录、报价、订单、结果与证书，没有任何音乐曲目数据或工具。为避免空壳对象和伪造映射，本适配器没有声明 `music-track`，也没有把检测项目冒充成音乐曲目。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到网关扩展目录。
2. 在网关环境中设置 `GOLD_STANDARD_ANALYTICS_AUTHORIZATION`，值为完整的 HTTP 头内容，例如 `Bearer gsa_live_...`。API Key 可在 Gold Standard Analytics 的 Account > Developer API 创建。
3. 至少授予 `catalog:read` 以读取目录；读取订单还需 `orders:read`。缺少权限时，上游工具可能不出现在工具列表中，调用会失败并映射为鉴权或上游错误。
4. 本配置通过静态 `Authorization` 头使用 API Key。上游也支持 OAuth 2.1，但本 `gateway.yaml` 片段不实现 OAuth 登录流程；若网关自身支持 OAuth，应改由网关完成授权，而不是把令牌写入仓库。
5. 不要将真实 API Key、OAuth 令牌或 `Bearer` 值写入清单、YAML 或 README。

## 未实测与限制

- 没有可用凭据，未对真实上游执行端到端读取；目录、订单和订单列表的响应字段形状依据仓库文档、技能说明和工具表推断，未用真实响应验证。
- `gsa.catalog.list` 的 `category` 参数是否接受显示名 `Supplements`、返回结构是否包含 `tests`/`bundles` 等顶层数组，未实测。
- `gsa.order.list` 的分页参数和返回数组字段名未在证据中给出，因此只实现最近订单读取，不生成 `next` 链接。
- `gsa.order.get` 的 `reference` 参数名来自上游技能文档；真实订单号格式未验证，清单示例不是真实订单。
- 未调用任何写工具、支付工具、退款工具或证书修改工具；未预取关联对象。
