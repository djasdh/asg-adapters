# Ecommerce Data API 适配器（ecommerce-data-70719969）

## 上游与地址

- 上游服务：Ecommerce Data API，`com.ecommercedataapi/ecommerce-data-api`，版本 2.1.0。
- 上游仓库与修订：`ecommercedataapi/ecommerce-data-api`，`e56b42b9c45a837b82a0cc91954ae43af85b741c`。
- MCP 地址：`https://ecommercedataapi.com/mcp`，Streamable HTTP。
- 适配器身份：`ecommerce-data-70719969`；平台身份：Ecommerce Data API。
- 官方文档：`https://ecommercedataapi.com/en/docs/mcp`。

## 已暴露能力

- 对象 `api`：读取上游端点说明与 Schema。地址示例：`ecommerce-data-70719969@api=ecommerce_api_search`。
- 对象 `product`：读取 Amazon 商品详情。地址示例：`ecommerce-data-70719969@product=amazon:B08N5WRWNW`，默认市场为 `US`；可用 `product=amazon:<ASIN>:<两位市场代码>` 指定市场。
- 对象 `transcript`：读取 YouTube 视频字幕/转录。地址示例：`ecommerce-data-70719969@transcript=dQw4w9WgXcQ`。
- 搜索能力：`gateway.search:ecommerce-data-70719969`，用于按自然语言检索上游端点，并返回 `api` 引用。

实现只使用只读链路：检索端点、描述端点、调用商品详情或字幕端点。没有调用任何创建、更新、删除、发布、上传或生成类操作。单个对象没有分页；搜索最多返回 `recallLimit` 指定数量，并限制在 20 条以内。

## 部署与网关

将 `gateway.yaml` 片段合并进 ASG 网关配置。三个原生工具分别绑定为：

- `ecommerce_api_search`
- `ecommerce_api_describe`
- `ecommerce_api_call`

它们都为远端 HTTP MCP，地址为 `https://ecommercedataapi.com/mcp`，并通过 `Authorization: env:ECOMMERCE_DATA_API_TOKEN` 注入凭据。`index.mjs` 不发起 HTTP 请求，只通过 `ctx.mcp.call` 调用上述绑定工具。

## 凭据要求

上游支持 OAuth 2.1（PKCE，浏览器登录），或使用 API Key 作为 `Authorization: Bearer <api-key>`。当前网关配置只实现了 API Key 路径：

1. 设置环境变量 `ECOMMERCE_DATA_API_TOKEN`。
2. 该变量的值应为完整的请求头值，例如 `Bearer <你的 API Key>`，除非网关运行环境会自动补充 `Bearer ` 前缀。
3. 不要把真实凭据写入仓库、YAML 或文档。

没有有效凭据时，上游调用会失败；适配器会把可识别的认证错误映射为 `OBJECT_AUTH_REQUIRED`，搜索则返回 `ok: false`。本适配器未实现 OAuth 交互，无法替用户完成浏览器授权。

## 实现方式与限制

- `product` 和 `transcript` 通过 `ecommerce_api_search` 找到对应端点，再经 `ecommerce_api_describe` 读取输入 Schema，最后用 `ecommerce_api_call` 读取数据。ID 映射、参数拼装、查询与调用的中间步骤都封装在适配器内部。
- 商品对象目前只支持 Amazon ASIN 详情；YouTube 对象目前只支持 11 位视频 ID 的字幕/转录。其他平台和其他对象类型没有在未取得 Schema 的情况下强行暴露。
- 上游通用工具 `ecommerce_api_search`、`ecommerce_api_describe`、`ecommerce_api_call` 的精确字段名没有出现在给定节选中。实现按工具语义和常见字段形式进行调用，并在返回参数校验错误时尝试其他字段组合；这只是兼容性处理，不能替代真实 Schema 核对。
- 没有公开可匿名读取的示例：上游要求认证。因此，文中的示例地址只表示格式和真实可识别的 Amazon ASIN / YouTube 视频 ID，不保证在未配置凭据时能成功返回数据。

## 未实测情况

本适配器未进行在线实测，原因是没有可用凭据，且当前环境不能调用上游。以下内容需要在真实环境确认：

- 网关对 `env:ECOMMERCE_DATA_API_TOKEN` 的替换方式，以及该值是否应包含 `Bearer ` 前缀；
- 上游通用工具的实际参数名与返回结构；
- 端点检索对“Amazon 商品详情”和“YouTube 字幕”查询的排序结果；
- 具体权限或套餐是否允许调用对应端点。

如果实测发现字段名或端点选择结果不同，应优先按上游真实 Schema 调整 `searchVariants`、`describeVariants`、`callVariants`、`productArgs` 和 `transcriptArgs`，不要把说明中的推测当成已确认接口。
