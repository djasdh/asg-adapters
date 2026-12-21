# Mattermost 帖子适配器

适配器 ID：`mattermost-491dea2a`

## 上游与地址

上游是 Mattermost 官方 Agents 插件（插件 ID `mattermost-ai`，仓库 `mattermost/mattermost-plugin-agents`，registry 修订 `8693c3b220e6c2f83cc1b95970826978b0aa056a`，MCP 版本 `2.16.0`）内置的 MCP 服务。远端入口为 Mattermost 站点上的 Streamable HTTP 地址：

`https://<mattermost_host>/plugins/mattermost-ai/mcp-server/mcp`

`gateway.yaml` 中的 `chat.example.com` 是部署占位符，必须替换为实际的 Mattermost 主机名；若站点带端口或子路径，也一并保留。

## 提供的能力

- 对象 `post`：地址格式为 `mattermost-491dea2a@post=<post_id>`，帖子 ID 为 26 位小写字母或数字。适配器调用上游 `get_post`，参数为 `post_id`，返回帖子对象；如果帖子属于某个线程且与根帖不同，则附带指向根帖的 `root` 链接。
- 搜索：提供 `gateway.search:mattermost-491dea2a`，调用上游 `search_posts`，参数为 `query` 和 `limit`（最多 50），返回形如 `mattermost-491dea2a@post=<id>` 的单行结果。
- 全程只读，只使用 `get_post` 和 `search_posts`，不调用发帖、编辑、删除等写操作。

manifest 中的帖子地址示例只展示 ID 格式，并不代表某个真实存在的帖子。

## 部署

1. 确认 Mattermost 已安装并启用 Agents 插件，且其 HTTP MCP 服务已开启并对当前网络可达。
2. 将 `gateway.yaml` 中的地址替换为实际站点入口。
3. 设置环境变量 `MATTERMOST_AUTHORIZATION`，值为完整的 `Bearer <PAT>`，不要把真实值写入仓库或配置文件。
4. 按 ASG 网关的扩展装载流程注册该适配器及两个 MCP 源。

## 凭据要求

Mattermost 不是公开无凭据服务，没有可直接读取的公开帖子示例。

上游默认支持 OAuth 2.0 动态客户端注册，但本适配器的网关配置使用静态请求头，因此按个人访问令牌（PAT）方式配置。PAT 在 Mattermost 的“用户设置 → 安全 → 个人访问令牌”中创建；该用户必须有权读取目标帖子，并有权执行帖子搜索。令牌过期、被撤销、权限不足或未启用相应功能时，读取会失败并可能返回 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

本次没有可用的 Mattermost 实例、PAT 或 OAuth 会话，未进行联网实测。已验证的内容仅限静态实现：地址格式、JSON 解析、常见响应包裹（如直接对象、`post`、`data`、`result` 以及搜索结果的 `items`/`results`/`posts` 集合）和错误分类。上游实际返回字段、`search_posts` 是否总是接受 `limit`、搜索排序与分页、PAT 的最小权限范围，以及站点子路径部署行为均需在真实环境中确认。若上游版本变更工具名或响应结构，适配器会以 `OBJECT_PARSE_ERROR` 或 `OBJECT_UPSTREAM_ERROR` 失败，而不会返回空壳数据。
