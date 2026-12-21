# Finatic 公开文档适配器

- 适配器 ID：`finatic-portfolio-062cf498`
- 平台：Finatic
- 上游登记服务：`dev.finatic/portfolio`（Finatic Portfolio MCP）
- 上游登记地址：`https://api.finatic.dev/mcp`
- 实际使用的公开端点和工具：`https://api.finatic.dev/mcp/developer` 的 `get_doc(path)`

## 提供的能力

本适配器只提供一个可独立寻址的 `document` 对象，用于读取 Finatic 公开文档页面。

示例地址：

```text
finatic-portfolio-062cf498@document=/docs/webhooks
```

`get_doc` 是所给材料中明确说明无需登录、无需 API Key 的公开工具。适配器把文档路径作为地址的一部分，解析时直接调用 `get_doc` 读取页面，不依赖搜索、会话或工具列表。

## 部署与凭据

将 `gateway.yaml` 与适配器文件一起部署，并保证网关能够访问：

```text
https://api.finatic.dev/mcp/developer
```

该公开文档工具不需要凭据，因此配置中没有设置认证头或密钥占位符。上游登记地址 `/mcp` 被描述为带 OAuth 的只读经纪账户服务；本适配器没有使用该端点上的账户、持仓、订单或交易数据，也没有调用任何写工具。

## 范围说明

材料只明确记录了 Developer MCP 的公开文档工具和需要 OAuth 的公司管理工具，没有给出可验证的经纪账户、持仓、订单或交易查询工具及其请求和响应 Schema，因此未实现 `portfolio`、`order`、`transaction`、`api` 或 `citation` 对象，也未实现搜索，以免把示例响应或文档内容冒充真实业务数据。公司管理工具需要 OAuth 登录且不在本适配器范围内。

## 未实测情况

本适配器未在真实 Finatic 服务上实测。实现依据材料中“`get_doc(path)` 返回 Markdown 文档页”的说明：若上游返回 `structuredContent` 对象则直接作为数据；若返回文本内容则封装为 `{ path, markdown }`。若实际上游响应格式不同，读取会按空文档或上游错误处理并报错。

路径只接受 `/docs/...` 形式的公开文档路径，并拒绝双斜杠和 `..` 路径段。上游返回“not found”或 404 类错误时映射为 `OBJECT_NOT_FOUND`，其他工具错误按读取失败抛出。
