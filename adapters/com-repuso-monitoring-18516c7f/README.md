# Repuso 评论监测适配器

## 适配器身份

- 适配器 ID：`com-repuso-monitoring-18516c7f`
- 适配器名称：Repuso 评论监测
- 上游平台：Repuso Monitoring，仓库 `repuso-hq/claude-plugins`，MCP 服务版本 `2.0.0`
- 上游地址：`https://api.repuso.com/public/v1/mcp`（Streamable HTTP）
- 适配器版本：`0.1.0`，ASG API 版本 `2`

适配器身份与上游平台身份分开：地址前缀固定使用适配器 ID，不把 `repuso` 或 `monitoring` 作为根命名空间。

## 对象与地址

适配器声明两种可独立寻址的业务对象，均需先解析为上游对象：

| 类型 | 含义 | 地址格式 | 示例 |
| --- | --- | --- | --- |
| `api` | 受监测的评论来源/接口配置，如 Google、TripAdvisor 等平台的采集配置 | `com-repuso-monitoring-18516c7f@api=<id>` | `com-repuso-monitoring-18516c7f@api=123` |
| `review` | 归一化后的单条评论 | `com-repuso-monitoring-18516c7f@review=<id>` | `com-repuso-monitoring-18516c7f@review=456` |

示例只展示地址格式，不保证示例 ID 在真实账号中存在。ID 为纯数字且不超过安全整数范围时按数字传给上游，其余按字符串传递。适配器原样返回上游对象数据，不伪造字段，也不补充未经证实的关系链接。

## 凭据要求

上游要求 Repuso API Key，所有对象读取都需要登录凭据。上游文档使用 Basic 认证：将 `:<API_KEY>` 做 Base64 编码后放入 `Authorization: Basic <base64>`。

本网关只支持用 `env:NAME` 替换完整请求头值，因此配置使用环境变量 `REPUSO_AUTHORIZATION` 保存完整请求头：

```sh
export REPUSO_AUTHORIZATION="Basic $(printf ':YOUR_API_KEY' | base64 | tr -d '\n')"
```

不要把实际密钥写入 `gateway.yaml`、README 或提交到仓库。如果沿用上游文档中的 `REPUSO_API_KEY_B64`，该变量只保存 Base64 部分，需要另行拼接 `Basic ` 前缀，不能直接作为本网关的头值。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入扩展目录 `com-repuso-monitoring-18516c7f/`。
2. 将 `gateway.yaml` 合并到网关配置，确保扩展键为 `com-repuso-monitoring-18516c7f`。
3. 在网关进程中设置 `REPUSO_AUTHORIZATION`。
4. 网关需能访问 `https://api.repuso.com/public/v1/mcp`。

实现只读，只通过 `ctx.mcp.call` 调用网关绑定的上游工具，不调用写操作。未提供搜索入口：节选没有给出可验证的查询工具或查询参数。

## 未实测与需要核对的内容

以下内容没有在真实 Repuso 账号上实测：

- 任务节选只给出了远程 MCP 地址、平台描述和对象类型，没有给出 `tools/list`、工具入参 Schema 或响应 Schema。
- `gateway.yaml` 按 v1 资源命名绑定 `get_api` 与 `get_review`，适配器按 `{ id }` 传参。上线前必须用真实 `tools/list` 核对工具名和参数名；若上游使用其他工具名或参数（例如 `api_id`），需要同步修正网关与代码映射。
- 未验证上游 `get_api` 或 `get_review` 是否返回 `structuredContent`，还是只返回文本 JSON；实现已兼容两者，但无法确认实际字段结构和是否存在外层包装字段。
- 未验证上游错误响应是否在文本中包含 `401`、`403`、`404` 或对应的英文关键词；无法识别时会返回 `OBJECT_UPSTREAM_ERROR`，凭据或权限问题可能因此无法精确归类为 `OBJECT_AUTH_REQUIRED`。
- 未验证 ID 的实际类型和长度；当前接受字母、数字、点、下划线、波浪号和连字符，长度上限 128。
- 未实现评论列表翻页或搜索、标签、回复、Webhook 配置等能力；节选未提供这些能力的工具与 Schema，且写操作不在本适配器范围内。
