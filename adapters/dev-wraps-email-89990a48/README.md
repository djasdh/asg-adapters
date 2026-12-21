# Wraps 联系人与发信域适配器

适配器 ID：`dev-wraps-email-89990a48`

## 上游与能力

上游是 Wraps 托管 MCP 服务 `https://api.wraps.dev/mcp`，对应 npm 包 `@wraps.dev/mcp@0.15.0`。本适配器只使用该托管端点公开文档列出的 API 工具，不启动本地 stdio 服务，也不调用依赖本机 AWS 凭据的 SES 工具（例如 `send_email`、`verify_domain_status`）。

当前提供三种可独立寻址的对象：

- `contact`：Wraps 联系人，地址为 `dev-wraps-email-89990a48@contact=<url-encoded-email>`。解析时调用 `list_contacts`，以 `search` 参数传入邮箱并做精确匹配。
- `domain`：SES 发信身份，地址为 `dev-wraps-email-89990a48@domain=<url-encoded-identity>`。解析时调用 `list_domains`，以 `search` 参数传入身份名称并做精确匹配。
- `account`：连接到组织的 AWS 账户，地址为 `dev-wraps-email-89990a48@account=<url-encoded-id>`。解析时调用无参数的 `list_aws_accounts` 并按账户 id 匹配。

搜索能力使用同一个托管端点，同时查询联系人和发信身份；返回的引用分别采用上述 `contact=` 与 `domain=` 地址，可用 `resolve` 直接读取。地址中的邮箱或身份名称必须做 URL 编码，例如 `user%40example.com`。

## 凭据要求

该上游没有可匿名读取的公开动态数据。所有调用都需要 Wraps API key，且该 key 的权限范围和所在组织的套餐决定能读取哪些数据。

`gateway.yaml` 通过 `Authorization: "env:WRAPS_API_KEY"` 传递请求头，网关会按原样使用该环境变量。因此部署时 `WRAPS_API_KEY` 应设置为完整的 Authorization 值，即包含 `Bearer ` 前缀的 `Bearer wraps_...`，而不是只有 `wraps_...`。不要把真实 key 写入仓库、manifest 或 README。

无需在网关侧安装或启动 npm 包；上游通过远端 HTTP 访问。适配器本身没有 npm 依赖。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与本说明放入适配器目录，保持入口为 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置，并确保三个 `mcp_sources` 键都在同一片段中定义。
3. 在网关运行环境中设置 `WRAPS_API_KEY` 为完整的 `Bearer wraps_...` 值后启动或重载网关。

## 未实测与限制

- 本适配器在交付前没有可用的 Wraps API key，未对 `https://api.wraps.dev/mcp` 进行真实调用验证。
- 参数名仅采用上游 README 明确写出的 `search`；为降低猜测风险，没有使用参数名未在节选中完整给出的 `get_contact`、`get_domain` 或 `get_account_health`。
- 响应解析兼容 `structuredContent` 以及常见的结果数组包装（如 `contacts`、`domains`、`accounts`、`items`、`results` 和 `data`）。如果上游实际字段名或包装结构不同，搜索可能返回空结果，对象解析可能报 `OBJECT_NOT_FOUND` 或上游响应解析错误。
- 搜索必须同时成功调用联系人和发信身份两个上游工具；任一调用失败时返回 `{ok:false}`，不把部分结果冒充完整成功。
- 只读实现，不调用创建、更新、删除、发送或其他写操作。
