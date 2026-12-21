# XCircle 适配器（xcircle-055518dc）

## 上游与能力

上游为 XCircle 的远程 MCP 服务：

- 服务标识：`me.xcircle/xcircle`
- 地址：`https://xcircle.me/mcp`
- 传输：Streamable HTTP
- 数据范围：仅公开的 X（Twitter）账号、帖子与主题串，不涉及受保护账号、私信或点赞
- 认证：公开文档声明无需 X 登录、无需 API Key；本适配器未配置任何凭据

本适配器是只读的，仅调用以下三个上游工具：

| 对象 | 地址格式 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `profile` | `xcircle-055518dc@profile=<handle>` | `lookup_x_profile` | 公开账号档案 |
| `post` | `xcircle-055518dc@post=<status_url>` | `lookup_x_post` | 单条公开帖子 |
| `thread` | `xcircle-055518dc@thread=<status_url>` | `export_x_thread` | 相连的公开主题串 |

可用示例：

- `xcircle-055518dc@profile=karpathy`
- `xcircle-055518dc@post=https://x.com/jack/status/20`
- `xcircle-055518dc@thread=https://x.com/jack/status/20`

`post` 和 `thread` 的地址接受 `x.com`、`twitter.com` 及其移动版域名下的 `/用户/status/数字` 链接，可省略协议；实现会在内部规范化为 `https://x.com/<用户>/status/<数字>` 后调用上游。`profile` 接受不带或带单个 `@` 的公开账号名。

`post` 与 `thread` 会根据地址中的作者生成一个 `author` 链接，指向同一适配器的 `profile` 对象。除该关联外，不添加推测性的业务链接。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 一起部署到 ASG 0.6.2 兼容网关。`gateway.yaml` 已为三个原生工具分别绑定一个仅适配器可用的 MCP 实例，均指向同一个远程服务。

不需要设置环境变量或密钥。上游按 IP 限流，网关调用超时为 30 秒；限流或上游故障会作为调用错误返回，不会生成替代对象。

## 解析与错误

- 优先读取 MCP 响应的 `structuredContent`；没有时解析文本内容中的 JSON。
- 上游工具返回 `isError` 时抛出错误，不把错误文本当作对象数据。
- 明显表示不存在或未授权的上游错误分别映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`；其他错误保留原始消息。
- 地址格式不合法时抛出 `OBJECT_INVALID_REF`。

## 未实现与未实测

- 未实现搜索：提供的上游文档中没有搜索类工具，因此未声明 `provides: ["search"]`。
- 未暴露 `get_followers_list`、`generate_interaction_circle`、`generate_activity_recap`：材料未给出这些工具的完整输入和响应结构，无法可靠地把结果拆成可独立寻址的引用记录，因此没有用空壳或猜测字段来冒充对象。
- 未暴露 `access-token`、`api`：它们只是注册表中的能力标签，不是上游工具或业务对象。
- 本适配器未在作者环境中实际联网调用 `https://xcircle.me/mcp`。输入字段名依据公开文档中的账号名、帖子链接和主题串链接用法映射，响应按上游 MCP 数据原样返回；若上游变更输入字段或响应格式，调用会显式报错，需要按最新 Schema 调整。
