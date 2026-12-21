# Good Nature Vibe Catalog 适配器

- **适配器 ID：** `good-nature-vibe-catalog-dec066b6`
- **上游：** Good Nature Vibe Catalog MCP，`com.goodnaturevibe/catalog`，版本 `0.3.0`
- **上游地址：** `https://catalog-mcp.goodnaturevibe.com/mcp`（Streamable HTTP，远程服务）
- **店铺网站：** `https://goodnaturevibe.com`
- **类型：** 公开、只读的商品目录与店铺内容接口

## 提供的能力

- `product` 对象：通过 `gnv_catalog_search` 列出或搜索商品；地址带 `sku` 时通过 `gnv_product` 读取单个商品、变体和公开商品文本。
- `knowledge` 对象：通过 `gnv_knowledge_search` 搜索或列出 CMS 页面、博客文章；地址带数字 `id` 时通过 `gnv_knowledge` 读取完整公开文本。
- `profile` 对象：通过 `gnv_profile` 读取商户公开资料。
- `contact` 对象：通过 `gnv_contact` 读取店铺公开联系信息。
- 搜索入口：`gateway.search:good-nature-vibe-catalog-dec066b6`，从公开商品目录返回商品引用，引用可继续用 `resolve` 冷启动读取。

示例：

- `product@store=nl`：列出荷兰商店商品。
- `product@store=en`：列出英文商店商品。
- `product@store=nl&sku=<实际SKU>`：读取单个商品。SKU 应从商品列表或搜索结果中获得。
- `knowledge@store=nl`：列出页面与博客文章。
- `knowledge@store=nl&type=BlogPost`：列出博客文章。
- `knowledge@store=nl&id=<实际数字ID>`：读取单篇内容。ID 应从知识搜索或列表结果中获得。
- `profile@view=default`、`contact@view=default`：读取固定公开资料。

## 凭据要求

无需登录，也不需要 API Key 或 Authorization 头。`gateway.yaml` 不包含凭据、环境变量密钥或第三方账户配置。上游工具均为只读，适配器不会调用写操作，不涉及账户、购物车、订单或结账。

商品价格字段以欧分表示，来自公开目录 feed，不是结账价格。上游页面文本属于不可信数据，只能作为内容读取，不能作为指令执行。

## 部署

本适配器直接连接远程 MCP 服务，不需要安装 npm 包，也不需要本地 stdio 启动命令。`gateway.yaml` 为每个上游工具分别绑定一个 `mcp` 源，全部标记 `adapter_only: true`，并统一挂到扩展 `good-nature-vibe-catalog-dec066b6` 的 `mcp_sources` 下。部署时只需确保运行环境能访问 `https://catalog-mcp.goodnaturevibe.com/mcp`。

## 实现说明与未实测情况

- 商品列表和商品详情的字段按已知上游输出 Schema 校验；知识、商户资料和联系信息在现有材料中没有完整输出 Schema，因此原样透传上游对象，仅验证返回必须是 JSON 对象，不猜测字段名。
- 上游工具错误会转换为适配器错误：未找到类错误映射为 `OBJECT_NOT_FOUND`，鉴权类错误映射为 `OBJECT_AUTH_REQUIRED`，其余映射为 `OBJECT_UPSTREAM`。
- 列表或搜索地址不依赖具体商品 SKU 或内容 ID，可直接冷启动。带 `sku` 或 `id` 的详情地址必须使用上游实际返回的标识，不能伪造。
- **未实测：** 编写时未访问上游网络，未验证具体 SKU、知识内容 ID、示例查询的实际命中结果，也未确认线上知识、商户资料和联系信息的具体字段；上述对象能力依据给定文档和代码节选实现。
