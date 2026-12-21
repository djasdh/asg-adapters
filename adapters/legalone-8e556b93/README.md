# LegalOne 适配器（legalone-8e556b93）

## 上游与地址

- 上游 MCP：`io.github.mcp-dir/legalone-mcp`（LegalOne，版本 `0.1.0`）。
- 仓库：https://github.com/mcp-dir/legalone-mcp
- 远端地址：https://api.mcp.ai/p_legalone ，传输类型为 Streamable HTTP。
- 适配器身份：`legalone-8e556b93`。LegalOne 是上游业务平台，适配器身份与平台身份分开。

## 对象

- `legalone-8e556b93@api=catalog`：类型 `api`，表示当前 LegalOne 连接可用的 API 目录。适配器只调用只读工具 `legalone_metadata`，返回授权范围、API 产品、API 基址和可用集合等信息。该对象需要上游有效授权，不需要也不能执行写操作。
- `legalone-8e556b93@package=legalone-mcp`：类型 `package`，表示上游 MCP 包的目录信息，包括名称、版本、仓库、远端地址和认证说明。数据来自提供的目录证据，不需要凭据，也不会访问网络。

没有实现搜索能力，也没有声明 `search_engines`。所有涉及上游的读取都只通过 `ctx.mcp.call('legalone_metadata', {})` 完成，未调用任何 create、update 或其他写工具。

## 部署与凭据

将 `gateway.yaml` 合并到网关配置。适配器只使用一个 MCP 源实例 `legalone_8e556b93_metadata`，它绑定原生工具 `legalone_metadata`。

`LEGALONE_AUTHORIZATION` 需要设置为网关访问 `https://api.mcp.ai/p_legalone` 时可用的完整 `Authorization` 头值，例如 `Bearer <access-token>`。仓库和交付文件中不包含任何实际凭据。

上游说明其 LegalOne API 使用 OAuth2 `client_credentials` 认证，由 Thomson Reuters 按律所开通；托管 MCP 连接还提供 magic-link 登录。网关是否能够用静态 `Authorization` 头代替交互式登录，需要按实际部署环境验证。若未提供有效授权，读取 `api=catalog` 会返回 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_FETCH_FAILED`，不会把工具错误当作对象数据；`package=legalone-mcp` 仍可读取。

如需切换到其他 LegalOne 管理员授权的凭据，只替换环境变量值，不要修改适配器代码或提交密钥。

## 未实测情况

- 未在真实 ASG 网关中部署执行，也未使用真实 LegalOne 凭据测试。
- 未验证 `https://api.mcp.ai/p_legalone` 是否接受静态 `Authorization` 头，未验证 OAuth 登录后的令牌格式和权限范围。
- 未验证 `legalone_metadata` 的实际返回字段结构；适配器兼容 `structuredContent` 和文本 JSON，并在非对象响应外层保留原值。
- 未实现、也未测试任何写操作或搜索功能。
