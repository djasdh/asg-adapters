# Mothership 货运单适配器

适配器 ID：`mothership-fe47c8b8`。上游为 Mothership 的远程 MCP 服务 `https://mcp.mothership.com`，通过 Streamable HTTP 提供货运报价、货运单查询和账单等能力。

本适配器只提供只读的 `shipment` 业务对象，即按标识读取 Mothership 账户中的一票货运单。

## 业务输入

对象地址格式：

```text
mothership-fe47c8b8@shipment=<identifier>
```

`<identifier>` 是 Mothership 的货运单标识，可以是 Mothership 参考号（例如 `MS123456`）、PRO 号、提单号（BOL）、取货号、发货人自有参考号或货运单 ID。标识会经过 URL 解码后作为原值传给上游；调用者不需要先查询内部 ID。

清单中的 `mothership-fe47c8b8@shipment=MS123456` 仅用于展示地址格式，不保证该号码存在于任何实际账户中。真实可读的标识由账户数据决定。

## 业务输出

成功时返回：

```js
{
  type: 'shipment',
  data: { /* Mothership 返回的货运单对象 */ }
}
```

`data` 保留上游 `shipment-get` 返回的货运单内容，不重排、不裁剪字段。根据 Mothership 文档，常见内容可能包括：

- `status`：状态名称、阶段、注意事项、取消原因；
- `carrier`、`service`、`coverage`：承运商、PRO/BOL/取货号、服务类型；
- `pickup`、`delivery`：时间窗、实际到达与完成时间、签收人、设施营业时间；
- `cargo`、`documents`、`trackUrl`：货物明细、单证链接和仪表盘链接；
- `invoicedTotalUsd`：开票总额，可能为 `null`；
- `activity`、`lastTrackingUpdateAt`、`lastKnownLocation`、`locationHistory`：最新轨迹和位置。

具体字段和嵌套结构以上游实际响应为准，本适配器不额外组合、筛选、计算或预取关联数据。

## 上游工具与中间转换

本适配器仅绑定并调用上游只读工具：

| 业务操作 | 上游工具 | 传入参数 | 中间转换 |
| --- | --- | --- | --- |
| 读取一票货运单 | `shipment-get` | `{ identifier }` | 解析并 URL 解码对象地址；从 `structuredContent` 或文本内容中读取 JSON；将上游错误归类为对象错误码 |

失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：对象地址格式错误或 URL 编码无效；
- `OBJECT_NOT_FOUND`：上游表示未找到该货运单；
- `OBJECT_AMBIGUOUS`：标识匹配到多票货运单，需要改用 Mothership 参考号；
- `OBJECT_AUTH_REQUIRED`：需要重新连接 Mothership 或授权失效；
- `OBJECT_INVALID_RESPONSE`：上游未返回可解析的货运单对象；
- `OBJECT_UPSTREAM_ERROR`：其他上游工具错误。

## 未提供的对象与能力

- **`music-track`**：所给上游材料是货运平台，未出现任何音乐曲目相关的数据、工具或字段，因此不实现，也不伪造该对象。
- **`price`**：材料中独立的报价能力是 `quote-create`，它会创建真实报价并写入用户账户，不符合只读要求；没有查到独立的只读报价查询工具。货运单内的 `invoicedTotalUsd` 属于 `shipment` 对象字段，不单独包装成 `price` 对象。
- **搜索**：材料只说明存在 `shipment-search`、`shipment-list`，没有提供它们的输入参数 Schema，无法在不猜测接口的前提下实现可靠搜索，因此不声明 `provides: ["search"]`，也不导出搜索运行时。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入网关的扩展目录。
2. 在网关配置中保留 `search.sources.mothership_shipment_get` 这一私有绑定，以及 `extensions.mothership-fe47c8b8.mcp_sources`。
3. 为网关进程提供环境变量 `MOTHERSHIP_AUTHORIZATION`，值为完整的 HTTP `Authorization` 请求头内容，例如 `Bearer <Mothership 访问令牌>`。不要把令牌写入仓库或 YAML。
4. 启动或重载网关后，用账户中实际存在的货运单标识调用 `resolve`，或通过对象地址读取。

## 凭据与授权要求

Mothership 上游使用 OAuth 2.1，需要已登录的 Mothership 账户，并且只能读取该账户有权查看的货运单。所给接口材料没有提供无需凭据即可读取的公开货运单示例，也没有说明静态 API Key。

`gateway.yaml` 只能通过 `env:MOTHERSHIP_AUTHORIZATION` 注入请求头，因此需要由部署方或外层登录流程取得并刷新 Mothership OAuth 访问令牌，再把有效令牌放入该环境变量。令牌缺失、过期、无权限或客户端未被授权时，上游会拒绝请求；适配器会尽量将这类响应归为 `OBJECT_AUTH_REQUIRED`。如果网关或 MCP 客户端本身支持 Mothership 的原生 OAuth 登录，也应确保实际发往上游的请求带有有效授权，而不是依赖本适配器获取令牌。

未包含任何实际凭据。

## 未实测情况

编写时没有可用的 Mothership 账户或访问令牌，因此没有对 `https://mcp.mothership.com` 发起真实调用。以下内容依据所给仓库文档静态实现，尚未实测：

- `shipment-get` 的实际输入 Schema 是否完全接受 `{ identifier: "..." }`；
- 上游成功响应是位于 `structuredContent`、文本 JSON，还是带包装字段的对象；
- “未找到”“匹配多个”“未授权”错误的实际文本和 `isError` 表现；
- `MOTHERSHIP_AUTHORIZATION` 静态请求头注入方式与 Mothership OAuth 令牌的实际兼容性；
- 清单示例 `MS123456` 仅来源于上游文档示例，未验证为可用货运单。
