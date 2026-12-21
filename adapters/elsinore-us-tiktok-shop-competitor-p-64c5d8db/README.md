# Elsinore 美国 TikTok Shop 竞品监控适配器

## 上游与地址

- 上游：`app.elsinore/tiktok-shop-alerts`，Elsinore 美国 TikTok Shop 竞品价格与新品提醒 MCP。
- 远端 MCP 地址：`https://api.elsinore.app/mcp`（Streamable HTTP）。
- 适配器 ID：`elsinore-us-tiktok-shop-competitor-p-64c5d8db`。
- 本适配器只读，不调用任何写入工具，也不通过其他通道访问上游。

## 已适配对象

- `alert=<store>`：调用 `get_store_events`，使用 `kind=all`、`limit=20`，返回该店铺近期全部变动事件。
- `price=<store>`：调用 `get_store_events`，使用 `kind=price_change`、`limit=20`，返回价格变动事件。
- `product=<store>`：调用 `get_store_products`，传入 `store`，返回店铺商品数据。

`<store>` 按上游文档可传 slug、店铺名、TikTok @handle 或数字 seller_id。示例使用文档中出现的 `cosrx-us` 与 `dream-pairs`。

未实现 `inventory`：材料中没有可验证的库存工具或库存数据接口，因此不声明该对象，也不伪造库存引用。材料同样没有给出单条事件或单个商品的稳定 ID，因此未生成指向单条记录的业务链接，相关响应保留上游原始结构。

## 部署

把 `gateway.yaml` 中的 `search.sources` 与 `extensions` 合并到网关配置即可。两个上游工具分别绑定为独立 MCP 实例：`elsinore_us_get_store_events` 对应 `get_store_events`，`elsinore_us_get_store_products` 对应 `get_store_products`。传输方式为远端 HTTP，无需本地安装命令。

## 凭据要求

上游公开文档称该托管端点无需 API Key、注册或 TikTok Seller OAuth。网关配置中未设置任何认证请求头，也不包含实际凭据。如果上游之后改为需要鉴权，适配器会把包含鉴权语义的错误映射为 `OBJECT_AUTH_REQUIRED`，需要再通过环境变量占位配置凭据。

## 未实测与注意事项

- 本文件未在真实网关中运行，也未实际请求上游端点；以下行为均依据节选文档与工具名称，未经过在线验证。
- `get_store_events` 的 `store`、`kind`、`limit` 参数来自文档示例，但响应字段结构未在材料中给出，适配器按 JSON 对象原样透传，不假设具体字段。
- `get_store_products` 工具存在，但材料没有给出完整参数表；适配器按店铺维度的 `store` 参数调用，这一点属于基于文档的推断，需在联调时确认。
- 未验证上游响应的实际分页方式、事件或商品 ID 字段以及错误文本；当前仅在 `isError` 时根据错误文本粗略区分未找到、鉴权与一般上游错误。
- 上游可能调整工具名、参数或响应格式，使用前应做一次实际读取验证。
