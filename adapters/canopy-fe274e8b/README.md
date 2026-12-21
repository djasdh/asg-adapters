# Canopy Amazon 商品与报价适配器

## 上游与地址

- 上游：Canopy API 的 Amazon MCP 服务（`co.canopyapi/mcp`，版本 3.2.0）。
- 远端地址：`https://mcp.canopyapi.co/mcp`，使用 Streamable HTTP。
- 适配器 ID：`canopy-fe274e8b`。
- 上游只读工具：`get_amazon_product`、`get_amazon_product_offers`。

## 对象与调用

- `canopy-fe274e8b@product=<ASIN>`：调用 `get_amazon_product`，返回商品详情对象。
- `canopy-fe274e8b@price=<ASIN>`：调用 `get_amazon_product_offers`，返回卖家报价与 Buy Box 信息对象。

ASIN 为 10 位字母或数字，适配器统一转为大写。两个对象均直接返回上游的 `structuredContent`；若上游仅返回文本，则解析其中的 JSON。上游错误会映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`，无效地址为 `OBJECT_INVALID_REF`，异常响应为 `UPSTREAM_INVALID_RESPONSE`。

未提供搜索能力：节选未包含搜索工具名称及输入输出 Schema，无法可靠实现查询到引用的映射。

## 部署

将 `gateway.yaml` 合并到网关配置，并在网关进程中设置环境变量 `CANOPY_API_KEY`。配置通过 `Authorization: Bearer` 请求头传递密钥，不需要在配置文件中写入实际凭据。

## 凭据要求

上游说明要求每个请求携带 Canopy API key，可从 canopyapi.co 获取。网关配置不实现 OAuth 自动发现，因此需使用 API key。缺少或无效凭据时，上游返回 401，适配器将其映射为需要认证的错误。

## 未实测与注意事项

- 未使用真实 API key 进行在线实测，响应结构、错误文案和限流行为未验证。
- 节选给出了工具名称和“按 ASIN 查询”的用途，但未包含完整的 MCP 输入 Schema；适配器按 `asin` 参数调用。若上游实际参数名不同，需要依据真实 Schema 调整 `index.mjs`。
- 未验证 `get_amazon_product_offers` 的完整响应结构，`price` 对象按原样透传上游对象。
- 未添加商品变体、库存、销量、搜索等对象，因为节选未提供其完整接口证据。
