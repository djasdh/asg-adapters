# SuprSend 只读适配器（suprsend-a9d85c48）

## 上游与地址

- 上游：SuprSend 官方托管 MCP 服务 `com.suprsend/mcp`，仓库 `suprsend/mcp`，上游版本 `0.6.11`。
- 服务地址：`https://mcp.suprsend.com/mcp`，传输方式为 Streamable HTTP。
- 固定工作区：可将网关配置中的 `url` 改为 `https://mcp.suprsend.com/mcp/<workspace>`，以只访问指定工作区。
- 适配器只做只读查询，不调用创建、更新、发布或删除类工具。

## 对象与地址

适配器地址由 `adapterId@对象类型=对象标识` 组成，对象标识可做 URL 编码：

- `suprsend-a9d85c48@user=<distinct_id>`：查询用户及其频道、订阅和通知偏好。
- `suprsend-a9d85c48@workflow=<slug>`：查询工作流定义与版本信息。
- `suprsend-a9d85c48@notification=<notification_log_id>`：查询单条通知日志。

上述对象均可在没有会话、没有先前搜索的情况下，凭完整地址直接调用 `resolve`。示例中的 `user_12345`、`welcome-email`、`ntf_12345` 仅用于展示地址格式，不是真实数据。当前不提供列表翻页或搜索能力，因为公开材料没有给出可确认的检索工具与参数 Schema。

## 部署

将 `gateway.yaml` 合并到 ASG 网关配置，并由网关加载 `asg-extension.json` 与 `index.mjs`。网关会为三个 MCP 源分别绑定 `get_user`、`get_workflow`、`get_notification_log` 工具。

部署前需设置环境变量：

- `SUPERSEND_MCP_AUTHORIZATION`：完整的 HTTP `Authorization` 头值，格式应为 `Bearer <access_token>`。

该变量只能通过环境注入，不要写入仓库或 YAML。

## 凭据与授权条件

SuprSend 托管 MCP 使用 OAuth 2.1。适配器不执行浏览器登录或 OAuth 授权流程，部署环境必须预先取得有效访问令牌并注入环境变量。若令牌缺失、过期、权限不足，或当前用户角色无权访问目标工作区，调用会返回 `OBJECT_AUTH_REQUIRED`。非管理员通常只具备读取权限，符合本适配器的只读定位。

## 未实测与接口核实说明

- 本次交付未使用真实 SuprSend 账号、访问令牌或工作区进行联调，所有调用路径均未实测。
- 公开材料仅说明了用户、工作流和投递/通知日志等能力，没有列出 MCP 工具名、参数名和响应 Schema。当前代码与网关使用 `get_user`（参数 `distinct_id`）、`get_workflow`（参数 `slug`）、`get_notification_log`（参数 `id`）作为映射；这些名称和参数属于待核实的接口假设，部署前必须对照实际 MCP 工具列表与输入 Schema 确认，如有差异需同步修改 `index.mjs` 的 `SPECS` 和 `gateway.yaml` 的 `tool`。
- 响应解析兼容 `structuredContent` 与文本 JSON，并会解包常见的 `data`、`result` 或类型命名字段；若上游实际返回结构不同，需要按真实响应调整 `unwrapPayload`。
- 若多工作区模式下上游工具还要求工作区标识参数，当前地址格式不包含该参数，应固定为单工作区地址或扩展对象地址后再使用。
- 未验证提取出的对象是否包含可生成其他对象 `links` 的稳定标识，因此当前不返回关联链接。
