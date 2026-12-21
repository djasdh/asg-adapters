# inboxy 适配器（inboxy-b30c61a1）

## 上游与地址
- 上游：inboxy（`net.inboxy/inboxy`），仓库 `inboxy/mcp`，固定版本 1.0.1。
- 服务地址：`https://mcp.inboxy.net`，Streamable HTTP，远端托管，无本地安装包、无 npm 依赖。
- 网关通过 `gateway.yaml` 直接以远端 HTTP MCP 接入，不需要部署本地进程。

## 凭据要求
- inboxy 的全部工具都需要账户认证。上游支持两种方式：交互式 OAuth 2.1（动态客户端注册 + PKCE），或静态 Bearer Key（`Authorization: Bearer ik_…`）。
- 本适配器采用静态 Bearer Key，环境变量名为 `INBOXY_API_KEY`（在 https://inboxy.net/account/keys 生成）；未配置时调用会失败并映射为 `OBJECT_AUTH_REQUIRED`。密钥可按单个别名做 address-scoped 限制。
- README 与配置中不含任何实际凭据。

## 对象与能力
- `email=<id>`：读取单封邮件，使用上游 `mail_read`。`email` 引用也可由搜索返回。
- `feed=<id>`：读取 RSS 订阅，使用上游 `feed_list` 拉取后按 id 定位。
- `rss-feed=<id>`：读取订阅源中的文章，使用上游 `article_read`；若响应含 `feed_id` 会附带指向 `feed` 的 links。
- 搜索：`gateway.search:inboxy-b30c61a1`，调用上游 `mail_search` 检索当前账户邮件，返回单行文本与 `email` 引用；结果字段按常见键名容错解析。
- 仅绑定只读工具，不调用任何发送、删除、修改类写操作。

## 未实测与注意事项
- 编写时没有可用凭据，所有调用均未做端到端实测。
- 证据材料只给出了工具分组与 `<group>_<action>` 命名约定，未附完整工具 Schema；`mail_read`、`mail_search`、`feed_list`、`article_read` 的精确入参（如 `id`、`query`、`limit`）以及响应字段名是按文档推断的，可能与线上实现存在差异，首次接入应核对并对齐。
- `feed` 通过列表过滤而非单独读取工具定位，若订阅数量很大且上游分页，可能无法命中后续页。
- 交互式 OAuth 未在网关配置中启用，需要改用 Bearer Key；如上游返回的其他错误码未覆盖，会作为普通上游错误抛出。
