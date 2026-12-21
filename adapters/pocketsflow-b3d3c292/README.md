# Pocketsflow 适配器（pocketsflow-b3d3c292）

## 上游与地址

- 上游：Pocketsflow 托管的 MCP 服务，接口文档标明为 Streamable HTTP。
- 地址：`https://www.pocketsflow.com/mcp`。
- 上游说明中列出的相关只读工具：`list_orders`、`get_order`、`list_products`、`search_store`。本适配器仅绑定前三个。
- 适配器地址命名空间：`pocketsflow-b3d3c292@...`。
- 本适配器只读，不调用创建、修改、删除、发送邮件或结账等写操作。

## 可解析对象

| 地址 | 返回类型 | 说明 |
| --- | --- | --- |
| `pocketsflow-b3d3c292@order=<id>` | `order` | 读取指定订单，优先调用 `get_order`，失败时回退到订单列表查找。 |
| `pocketsflow-b3d3c292@product=<id>` | `product` | 从商品列表中查找指定商品。 |
| `pocketsflow-b3d3c292@collection=orders` | `collection` | 返回订单引用记录列表。 |
| `pocketsflow-b3d3c292@collection=products` | `collection` | 返回商品引用记录列表。 |

集合中的 `ref` 只指向适配器能够再次解析的 `order` 或 `product` 地址。列表中的每一行都来自上游响应；若响应非空但缺少可用 ID，则报错而不是生成无法解析的引用。

## 部署与凭据

1. 将 `index.mjs`、`asg-extension.json` 交给 ASG 加载。
2. 将 `gateway.yaml` 中的 `search.sources` 合并到网关配置；三个原生工具各绑定一个实例，并全部列入 `extensions.pocketsflow-b3d3c292.mcp_sources`。
3. 设置环境变量 `POCKETSFLOW_MCP_AUTHORIZATION`。上游要求在请求头中发送 `Authorization: Bearer <Pocketsflow API key>`，因此该变量的值应包含完整的 `Bearer ` 前缀和密钥本身，例如测试模式使用 `Bearer pk_test_...`，正式模式使用 `Bearer pk_live_...`。本文不包含任何实际凭据。
4. 如果没有 API key，可在支持 OAuth 2.1 + PKCE 的 MCP 客户端中连接上游完成授权；但本仓库给出的网关片段只展示了 API key 请求头方式，未验证网关是否代为完成浏览器 OAuth 流程。

## 未实测情况与实现假设

- 本适配器在无凭据、无网络请求的条件下编写，没有对真实 Pocketsflow 账户执行过调用，也没有验证真实订单、商品 ID 的具体格式。清单中的 UUID 只是地址格式示例，不代表实际存在的记录。
- 材料只给出了工具名称和简介，没有给出工具入参、出参的完整 JSON Schema。实现按常见 MCP 响应形态兼容 `structuredContent` 和文本 JSON，并兼容数组、`orders`/`products`、`items`、`results`、`data` 等列表包装。
- `list_orders` 和 `list_products` 使用空参数调用，依赖上游提供默认返回结果；未实现分页，因为材料中没有可查证的游标参数名或分页响应结构。集合只反映上游默认返回的这一页数据。
- `get_order` 的参数名未被材料确认。实现依次尝试 `order_id`、`id`、`orderId`，仅在上游返回参数校验类错误时换下一个名称；如果仍然失败，则改为扫描 `list_orders` 的默认结果。
- `product` 对象没有可查证的 `get_product` 绑定，因此通过 `list_products` 查找；若商品不在默认返回页中，会返回找不到，而不是猜测其他接口。
- `search_store` 的入参和结果结构没有可查证 Schema，无法可靠映射为搜索引用；因此未启用搜索能力，也没有把工具错误包装成对象。
- `email` 相关区域在上游说明中用于发送邮件，不是可独立读取的业务对象；`store` 没有可查证的单对象读取工具。二者均未暴露。
