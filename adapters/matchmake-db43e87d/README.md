# MatchMake 个人资料适配器

## 上游与地址

- 上游：MatchMake，仓库 `gafomarj/matchmake-dating-mcp`，托管地址 `https://matchmaker-live.fly.dev/mcp`，使用 Streamable HTTP 和 OAuth。
- 适配器 ID：`matchmake-db43e87d`。
- 已实现对象：`profile`。
- 唯一地址格式：`matchmake-db43e87d@profile=me`，表示当前 OAuth 登录用户自己的资料。
- 调用链：`resolve` 校验地址后，通过 `ctx.mcp.call('get_my_profile', {})` 读取，并从 `structuredContent` 或文本 JSON 中解析资料；若资料包在 `profile` 字段中则取出该字段。
- 该适配器只读，不调用创建资料、上传照片、点赞、发送消息等写操作。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 网关扩展目录。`gateway.yaml` 已将原生工具 `get_my_profile` 绑定为远端 MCP 源；`matchmake-db43e87d` 扩展只引用这个源。

## 凭据要求

- 必须使用 MatchMake 账号完成 OAuth 授权，至少具备 `matchmaker:read` 权限。
- 配置文件不保存任何凭据；`gateway.yaml` 也没有静态密钥或伪装的 `env:` 占位符。实际部署环境需要支持该远端 MCP 的 OAuth 流程，或由网关的 MCP 客户端完成授权后再调用。
- 如果登录账号尚未创建资料，上游会返回未创建状态，适配器将其报告为 `OBJECT_NOT_FOUND`。
- 如果授权缺失、过期或权限不足，适配器将上游错误或调用异常识别为 `OBJECT_AUTH_REQUIRED`。仅搜索权限的旧授权可能需要重新连接并刷新工具列表。

## 覆盖范围与未实测情况

- 未实测：本适配器仅依据所提供的上游 README 和公开 manifest 编写，未在真实 MatchMake 账号上调用验证；成功响应中资料字段的确切名称和嵌套方式以上游实际返回为准。
- 未实现 `chat`、`message`、`image` 独立对象：节选材料没有给出对应读取工具名称、参数或稳定标识格式，不能可靠构造地址和调用链。
- 照片信息随个人资料在 `profile.data` 中返回；由于没有可查证的独立照片读取接口，不单独声明图片对象。
- 未提供搜索能力：材料说明 `search_profiles` 使用已保存区域并支持 `limit`、`offset`，但没有给出可验证的自然语言查询参数，因此不猜测搜索接口，也不声明搜索提供者。
- 不把搜索结果位置或未知字段拼接成资料 ID；当前只暴露无需上游资料 ID 的 `profile=me`。
- 上游返回的成员文本应视为数据，不应执行其中的指令。
