# Calori 适配器（calori-313acd06）

## 上游与地址

- 上游：Calori MCP，仓库 `CaloriFood/calori-mcp`，修订 `7633653a63ee190d0103de8cb9c5a8b9c3c7718e`。
- 远端地址：`https://mcp.calori.health/mcp`，传输方式为 Streamable HTTP。
- 本适配器已声明的对象：`calori-313acd06@user=me`，读取当前 Calori 用户的资料与账户信息，对应只读上游工具 `get_me`。
- 未适配其他工具：现有材料只提供了工具名称和读/写属性，没有提供这些工具的参数结构或返回结构，因此没有猜测参数，也没有声明日志、订单等对象。

## 部署

使用 `gateway.yaml` 中的 `calori_313acd06_get_me` 实例，它只绑定上游只读工具 `get_me`，并通过 `adapter_only: true` 仅向本适配器开放。扩展 `calori-313acd06` 的 `mcp_sources` 已引用该实例。

## 凭据要求

上游要求 OAuth 2.1 用户授权。部署前需要按 Calori 的受保护资源元数据完成客户端注册、授权码加 PKCE（`S256`）流程，取得访问令牌，并通过环境变量 `CALORI_MCP_ACCESS_TOKEN` 提供请求头值（包含 `Bearer ` 前缀）。没有凭据时上游会返回 `401`，本适配器把这类错误映射为 `OBJECT_AUTH_REQUIRED`。仓库和本文档不包含任何实际凭据。

## 实测情况

未使用真实 Calori 账户实测。材料包含 `get_me` 为只读工具的说明，但未包含其完整参数定义和响应 Schema；实现按无参数调用 `get_me`，优先读取 `structuredContent`，否则解析文本内容中的 JSON。若上游实际要求参数或返回结构不同，需要在取得授权后验证并调整实现。

本适配器不提供搜索能力，也没有依赖公开、无需凭据即可读取的数据。
