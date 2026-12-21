# Pangolinfo 亚马逊电商数据适配器

适配器 ID：`pangolinfo-e-commerce-amazon-data-ed5bcc89`。本适配器只读访问 Pangolinfo 托管的 MCP 服务，不执行任何写操作。

## 上游与地址

- 上游项目：`pangolinfo/pangolinfo-mcp`，修订 `8a1821551eedafe8b7261a1a0ce945a7c58eb1bc`。
- 托管地址：`https://mcp.pangolinfo.com/mcp`，传输方式为 Streamable HTTP。
- 部署时不需要安装 npm 包、启动本地进程或配置 stdio；`gateway.yaml` 已直接把两个上游原生工具绑定为远端 MCP 源。

## 凭据要求

需要有效的 Pangolinfo API Key。没有凭据时，商品、评论和搜索调用都会失败，适配器会尽量把鉴权类错误标记为 `OBJECT_AUTH_REQUIRED`。

在网关进程中设置环境变量：

```bash
export PANGOLINFO_AUTHORIZATION='Bearer pgl_xxxxxxxx'
```

`gateway.yaml` 只引用 `env:PANGOLINFO_AUTHORIZATION`，不要把实际密钥写进配置文件。密钥从 Pangolinfo 控制台获取；上游文档说明新账户每月有 60 个免费 Credits，具体计费以官方为准。

## 已提供的对象

- `product=amazon:<ASIN>`：调用 `get_amazon_product`，返回该 ASIN 的商品详情，并链接到评论对象。示例：`pangolinfo-e-commerce-amazon-data-ed5bcc89@product=amazon:B08N5WRWNW`。
- `review=amazon:<ASIN>`：调用 `collect_ecommerce_data` 的 `reviews` 操作，返回该商品的评论数据，并链接回商品对象。示例：`pangolinfo-e-commerce-amazon-data-ed5bcc89@review=amazon:B08N5WRWNW`。
- `search-result=amazon:<URL编码关键词>:<排名>`：调用 `collect_ecommerce_data` 的search操作，按关键词和从 1 开始的排名返回单条搜索结果，并链接到对应商品。排名超过 20 时自动换算上游页码。示例：`pangolinfo-e-commerce-amazon-data-ed5bcc89@search-result=amazon:wireless%20earbuds:1`。

地址中的 ASIN 会统一转为大写。搜索结果只把能识别出 ASIN 的记录计入排名。

## 搜索入口

`gateway.search:pangolinfo-e-commerce-amazon-data-ed5bcc89` 按关键词查询亚马逊美国站商品。返回的每条结果引用都指向一个可独立解析的 `search-result` 地址；`recallLimit` 最多取 20 条。关键词、页码和排名换算都封装在适配器内。

## 未实测与限制

- 本次交付未使用真实 API Key 联网实测，所有调用路径都未经过线上验证。
- 工具名 `collect_ecommerce_data`、`get_amazon_product` 以及 `collect_ecommerce_data` 的 `reviews` 操作来自上游 README；`platform`、`operation: "search"`、`query`、`pageSize`、`page` 等参数写法也依据该 README，但提供的材料没有完整工具 Schema。接入真实网关后应先用一个商品和一个关键词核对参数名与响应结构。
- 商品结果通过响应中的 `asin`/`ASIN` 字段或 `/dp/<ASIN>` 链接识别；评论和搜索结果保留上游返回的原始结构，不对内部字段做进一步改写。
- 上游材料提到关键词趋势能力，但没有给出可核验的工具名和参数，因此没有声明 `trend` 对象。
- 评论、商品和搜索接口可能消耗 Credits；上游错误文本中若不含明确的鉴权、未找到或 JSON 解析特征，会返回 `OBJECT_UPSTREAM_ERROR`。
- 超时时间设为 120 秒；若上游实际响应更慢，可在 `gateway.yaml` 的两个源上调整 `timeout_ms`。
