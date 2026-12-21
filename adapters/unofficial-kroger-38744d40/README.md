# unofficial-kroger-38744d40

Kroger 系门店商品查询适配器，封装上游 `Unofficial Kroger MCP`（仓库 `josephcoz/unofficial-kroger-mcp`，revision `70d3557df9b37e5eacfd365e43240c09ce513b88`，领域 commerce）。

## 上游与地址

- 上游托管地址：`https://grocery-mcp.josephcoz.com/mcp`（Streamable HTTP，远程 MCP）。
- 官方说明：无需 Kroger API Key，无需本地安装；该服务是自建 OAuth 2.1 授权服务器，连接后由浏览器跳转到用户自己的 Kroger 账号完成授权。
- 上游对全部工具要求已登录用户，明确声明“无匿名使用”。因此本适配器的对象读取和搜索在未完成授权时会失败，并映射为 `OBJECT_AUTH_REQUIRED`。
- 上游声明的 Kroger 授权范围为 `product.compact` 与 `cart.basic:write`，即使本适配器只调用只读工具，授权流程仍要求这些范围。

## 部署

- 纯远端 MCP，无需本地进程；`gateway.yaml` 中三个来源实例均使用 `type: http`，通过 `npx`/stdio 启动不适用。
- 每个上游原生工具单独绑定一个实例：`find_stores`、`get_preferred_store`、`search_products`，全部 `adapter_only: true` 并列入 `extensions.unofficial_kroger_38744d40.mcp_sources`。
- 授权不是静态请求头，不能写成 `env:` 占位符；需由支持远程 MCP OAuth 的网关或客户端完成授权流程。若网关不代为处理 OAuth，工具调用会因未授权而失败。

## 凭据要求

- 不需要也不包含 Kroger 开发者 API Key、Cookie、Token 或任何实际凭据。
- 需要一个 Kroger 系门店账号（Kroger、Smith's、King Soopers、Fred Meyer、Ralphs、QFC、Fry's、Harris Teeter 等）完成 OAuth 登录授权。
- 本文件与配置中不含任何实际凭据。

## 对象与能力

- `store`：`store=preferred` 通过 `get_preferred_store` 读取已保存的常购门店；`store=id=<门店ID>;zip=<邮编>[;chain=<连锁名>]` 通过 `find_stores` 定位指定门店，地址中同时保留定位所需邮编与可选连锁名，以便冷启动解析。示例中的门店 ID、邮编、连锁名仅示范格式。
- `product`：`product=<UPC>;term=<urlencoded 检索词>`，通过 `search_products` 检索并匹配 UPC；若检索词未命中会改用 UPC 再查一次。示例 UPC 仅示范格式，未验证实际存在。
- 搜索能力 `gateway.search:unofficial-kroger-38744d40`：按关键词调用 `search_products`，返回可解析的商品引用与单行描述，错误时返回 `{ok:false}`。
- 仅使用只读工具；未调用 `add_to_cart`、`set_preferred_store`、`clear_recent_cart_adds`、`disconnect`，也未接入 `show_products`、`recent_cart_adds`。
- 未将上游“access token”“API”等平台概念建模为业务对象。

## 未实测说明

- 未连接线上服务实测，未验证 OAuth 授权在目标网关中的落地方式。
- 上游仓库 README 只给出了工具用途，未提供输入/输出 JSON Schema。实现中 `find_stores` 使用参数 `zip`、可选 `chain`，`search_products` 使用参数 `terms`（单元素数组），响应字段做了多别名兼容解析（如 `locationId`/`storeId`/`id`、`stores`/`locations`/`results`、`upc` 等）。这些参数名与响应结构按文档推断，接入前应以真实工具 Schema 与一次成功响应校正。
- 商品搜索结果可能因上游按门店或账号状态返回不同内容；授权过期、未设置常购门店、商品下架等情况均会按错误返回。
- `store=id=...;zip=...` 与 `product=<UPC>;term=...` 的示例值仅用于说明格式，未实测其可解析性。
