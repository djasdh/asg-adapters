# whalesync-0a332509

Whalesync 问题读取适配器，上游为 `com.whalesync/whalesync`。

## 上游与地址

- 上游仓库：https://github.com/whalesync/whalesync-mcp
- MCP 地址：`https://api.whalesync.com/mcp`
- 传输方式：远端 Streamable HTTP，无需安装或运行本地上游包。
- 本适配器只调用只读工具 `sync_get_issue`，不调用创建、更新、激活、暂停、重试或删除类工具。
- Search 源 `whalesync_issue` 仅对该工具做适配器内部绑定，不提供搜索能力，`provides` 为空。

## 部署

将 `index.mjs` 与清单一起部署，并按 `gateway.yaml` 配置网关。`extensions.whalesync-0a332509.mcp_sources` 只绑定 `whalesync_issue`。

## 凭据与授权

上游使用 OAuth 2.1 + PKCE，首次连接时由客户端打开浏览器登录 Whalesync 账号并授权；没有可直接粘贴的 API Key。README 说明授权时可选择只读访问。

网关配置通过环境变量 `WHALESYNC_MCP_AUTHORIZATION` 传递完整的 `Authorization` 请求头值，例如 `Bearer <OAuth access token>`。这里仅为格式说明，文件中不包含任何实际凭据。使用支持远程 MCP OAuth 的客户端时，应先完成浏览器授权，再取得可用的访问令牌。

## 对象与地址

仅声明 `issue` 对象：

- 地址格式：`whalesync-0a332509@issue=<issueId>`
- 示例：`whalesync-0a332509@issue=123`
- `123` 仅用于演示地址格式，不是已验证存在的实际记录；真实 `issueId` 应从已授权账户的 `sync_list_issues` 结果或上游返回中取得。
- 返回数据会兼容 `structuredContent`、直接 JSON 文本，以及 `{ issue: ... }`、`{ data: ... }`、`{ result: ... }` 等包装；空对象、不可解析文本或工具错误不会被当作有效问题对象返回。

未声明 `map` 和 `workflow`：节选没有给出它们可独立寻址的读取工具、ID 格式或返回 Schema。`map` 仅出现 `sync_get_mappings` 工具名，无法确认其独立地址与参数；`workflow` 在工具清单中没有对应的读取工具。

## 未实测情况

- 当前没有 Whalesync OAuth 令牌，未对 `https://api.whalesync.com/mcp` 发起真实调用，也未验证示例 ID 对应的记录是否存在。
- 节选只提供工具名称，没有提供 `sync_get_issue` 的输入/输出 Schema。实现按 `issueId` 字段传参，并兼容结构化内容与 JSON 文本返回；若线上参数名或返回结构不同，需要依据官方 Schema 调整。
- 错误分类依赖上游错误文本中的认证、未找到和状态码关键词；实际错误码与文案可能需要在真实账户下校准。
- 未实现分页、搜索和写操作；`map`、`workflow` 因证据不足未暴露，避免伪造接口或 ID。
