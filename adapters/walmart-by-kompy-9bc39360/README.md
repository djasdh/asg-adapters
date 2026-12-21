# walmart-by-kompy-9bc39360

## 上游与地址

- 上游服务：Walmart MCP Server by Kompy（`io.kompy/walmart`，版本 `1.1.1`）
- 仓库：`kompy-io/walmart-mcp`，节选修订 `70e70358e6d3098a56e84891820edecf89da99a8`
- 传输地址：`https://api.kompy.io/mcp`，Streamable HTTP
- 文档：`https://kompy.io/docs/mcp`

## 对象与地址

三个对象均以 Walmart 商品 ID 定位，不依赖搜索、工具列表或历史会话：

| 对象 | 地址格式 | 上游工具 | 数据 |
|---|---|---|---|
| `product` | `walmart-by-kompy-9bc39360@product=<商品ID>` | `product` | 商品详情 |
| `price` | `walmart-by-kompy-9bc39360@price=<商品ID>` | `history_product` | 商品维度价格历史 |
| `review` | `walmart-by-kompy-9bc39360@review=<商品ID>` | `reviews` | 该商品的评价集合 |

`review` 表示商品下的评价集合，单条评价没有已证实的独立地址，因此内嵌在对象数据的评价数组中，不生成不可解析的逐条引用。三个对象之间通过 `links` 互相指向同一商品的其他视图。

## 凭据要求

上游工具调用需要认证，可使用 Google OAuth 或 Kompy API Key（`X-API-Key`，形如 `wmp_...`，在 `https://kompy.io/dashboard` 获取）。本适配器的网关配置只使用环境变量 `KOMPY_API_KEY`，不包含任何真实凭据。

调用会计入 Kompy 套餐额度。未发现无凭据即可成功读取上述业务对象的公开路径，因此没有提供免登录实测示例。若客户端仅支持 OAuth，需要网关具备相应 OAuth 流程，不能只依赖此静态请求头配置。

## 部署

1. 设置网关环境变量 `KOMPY_API_KEY`。
2. 将 `gateway.yaml` 片段并入网关配置；三个上游工具分别绑定为独立 MCP source，并统一加入 `walmart-by-kompy-9bc39360` 扩展示例的 `mcp_sources`。
3. 将 `asg-extension.json` 和 `index.mjs` 作为同一扩展加载。

本适配器不需要安装 npm 包，直接访问托管 MCP 端点。上游仓库也提供需 Node.js 20+ 和 `KOMPY_API_KEY` 的本地 stdio 版本，但本配置未采用。

## 调用链与错误处理

`resolve` 校验地址格式与类型，调用对应的单个上游工具，并传入 `item_id`。响应优先取 `structuredContent`，否则解析首个文本内容中的 JSON；随后取 `data` 包裹并做基本结构校验。

- 地址非法：`OBJECT_INVALID_REF`
- 上游要求认证：`OBJECT_AUTH_REQUIRED`
- 上游报告不存在：`OBJECT_NOT_FOUND`
- 调用失败或上游错误：`OBJECT_UNAVAILABLE`
- 响应为空、非 JSON 或缺少必要对象/数组：`OBJECT_INVALID_RESPONSE`

`product` 要求商品主体至少带有标题、名称、商品 ID 或 SKU 等身份字段；`price` 要求存在价格历史数组；`review` 要求存在评价数组。允许的常见数组字段名已写在 manifest 的对象说明中。

## 搜索能力

未提供 `search` 引擎，`provides` 为空。任务节选没有给出 `search` 工具的完整入参 Schema 与结果结构，无法可靠实现查询构造、分页或结果引用提取；因此只实现有工具说明支持的按商品 ID 直接读取。

## 未实测情况

本适配器为静态编写，未在本次环境中联网调用上游，也未验证真实 API Key。以下事项需要在启用前用实际凭据确认：

- 三个上游工具的入参字段是否确为 `item_id`，以及是否要求字符串形式；
- 上游响应的实际包裹层级与字段名是否落在本实现的兼容范围内；
- 示例商品 ID `306209462` 是否仍可在上游读取，以及是否有额度可用；
- 网关是否按原样将 `X-API-Key` 作为 `env:KOMPY_API_KEY` 发送。

如果实际 Schema 与上述假设不同，应以上游返回的工具定义为准调整参数名和解析逻辑，不应把上游错误当作商品对象返回。
