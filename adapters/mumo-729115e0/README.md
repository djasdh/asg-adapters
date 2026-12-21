# mumo 单源适配器（mumo-729115e0）

## 上游

- 平台：mumo（`chat.mumo/mcp`，仓库 `mumo-chat/mumo-mcp`）
- 地址：`https://mumo.chat/api/mcp`（Streamable HTTP）
- 适配器 ID：`mumo-729115e0`

## 暴露对象

| 对象 | 引用格式 | 上游读取工具 | 说明 |
|---|---|---|---|
| `chat` | `mumo-729115e0@chat=<session_id>` | `get_session` | 读取完整会话，包含各轮次的模型回答、分组反应和反应内容。`reaction` 没有独立读取工具，因此作为会话轮次内的数据返回，不单独生成引用。 |
| `model` | `mumo-729115e0@model=<model_id_or_family>` | `list_models` | 按模型 ID、模型名称或家族名定位一个可用模型记录。 |

示例引用只表示格式，不代表上游已存在的记录；`session_example` 不是真实会话 ID。已知 `<session_id>` 时可直接冷启动读取 `chat`；已知模型 ID 或家族名时可直接冷启动读取 `model`，不需要先执行搜索或依赖会话状态。

## 部署与凭据

1. 设置环境变量 `MUMO_API_KEY`，值为 mumo 平台 API Key（以 `mmo_live_` 开头）。网关配置只引用 `env:MUMO_API_KEY`，本文件不包含任何实际凭据。
2. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 的扩展片段部署到 ASG。
3. 网关通过两个独立的上游 MCP 绑定访问 `get_session` 和 `list_models`，请求头使用 `Authorization: Bearer <MUMO_API_KEY>`。

按上游说明，`initialize` 与 `tools/list` 可能无需密钥，但所有工具调用均需要 API Key。上游还提供 OAuth 地址 `https://mumo.chat/api/mcp/oauth`，本适配器未配置该认证方式。

## 未实测与限制

- 当前环境没有真实 `MUMO_API_KEY`，未对上游工具调用做在线实测；调用参数依据上游 README 中公开的工具名、`session_id` 字段和 `get_session` 的会话读取语义实现。
- 上游没有提供无需凭据即可读取的公开动态数据，也没有文档化的查询过滤接口，因此未声明搜索能力，也未暴露 `list_sessions` 列表对象。
- `list_models` 的嵌套响应结构未在材料中完整给出，模型解析采用兼容常见分组的递归定位；若同一家族返回多个模型，会取上游返回顺序中的第一个匹配项，不猜测或伪造模型 ID。
- 认证失败返回 `OBJECT_AUTH_REQUIRED`，未找到对象返回 `OBJECT_NOT_FOUND`，引用格式错误返回 `OBJECT_INVALID_REF`，上游异常返回 `UPSTREAM_ERROR` 或 `UPSTREAM_UNAVAILABLE`。
- 仅执行只读操作；未绑定或调用 `create_deliberation`、`ask_a_model`、`append_round`、`share_session` 等创建或修改类工具。
