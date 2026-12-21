# google-workspace-taylor

## 上游

- 上游项目：`taylorwilsdon/google_workspace_mcp`
- 固定版本：PyPI 包 `workspace-mcp==2.10.2`
- 证据版本：仓库修订 `bbf44812a8d7ac82d56ca8bf12b878fe75669859`
- 协议：MCP，stdio 模式；适配器只调用只读工具

## 地址与对象

适配器 ID 为 `google-workspace-taylor`，平台身份与适配器身份分开。支持以下可独立寻址对象：

| 对象 | 地址格式 | 读取工具 | 说明 |
| --- | --- | --- | --- |
| Google 文档 | `google-workspace-taylor@document=<documentId>` | `get_doc_content` | 返回文档 ID 与上游文档文本 |
| Gmail 邮件 | `google-workspace-taylor@email=<messageId>` | `get_gmail_message_content` | 返回消息 ID 与上游邮件文本 |
| Google 日历 | `google-workspace-taylor@calendar=<calendarId>` | `get_calendar_events` | 返回日历 ID 与该日历的事件列表文本；`primary` 表示授权用户主日历 |

已知 ID 可直接 `resolve`，不依赖搜索、工具列表、会话或历史对话。对象数据中的 `content` 保存上游返回文本，未把工具错误当作对象返回。未声明 `links`，因为节选未提供可核验的跨对象 ID 关系。

未实现搜索：节选没有给出搜索工具的完整 Schema、参数和返回结构，无法可靠实现搜索与结果 ID 提取，因此没有声明 `search_engine`。

## 部署

网关为每个原生工具单独启动一个 stdio MCP 实例，启动命令为：

```text
uvx --from workspace-mcp==2.10.2 workspace-mcp --transport stdio
```

部署环境需要安装 `uv`/`uvx`，并允许运行 Python 3.11+ 的 `workspace-mcp` 包。三个实例各自使用一个独立进程，但应共享可用的已授权凭据存储。`gateway.yaml` 中只使用环境变量占位符，不包含实际凭据。

## 凭据要求

Google Workspace 的文档、Gmail 和日历均需要用户 OAuth 授权，没有公开免凭据读取路径。

- 需要提供 `GOOGLE_OAUTH_CLIENT_ID` 和 `GOOGLE_OAUTH_CLIENT_SECRET` 环境变量，值为自建 Google Cloud OAuth 客户端凭据。
- 需要在 Google Cloud 项目中启用 Docs、Gmail、Calendar 相关 API，并为对应用户授予读取权限。
- 首次授权通常需要浏览器完成 OAuth 回调；无浏览器的网关主机需要预先完成授权并让 stdio 实例可访问凭据存储。
- 目标文档、邮件、日历必须对授权用户可见，否则上游会返回权限或未找到错误，适配器分别映射为 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_NOT_FOUND`。

## 未实测与限制

- 未使用真实 Google OAuth 凭据进行端到端实测；上述工具调用和返回解析尚未在真实账号上验证。
- 节选未包含 `get_doc_content`、`get_gmail_message_content`、`get_calendar_events` 的完整 JSON Schema 和返回样例。适配器按上游公开只读工具名调用，只传递最小 ID 参数，并把上游文本完整放入 `content`；若 2.10.2 的实际参数或工具名有差异，需要按实际 Schema 调整。
- `calendar` 对象表示一个日历及其事件列表文本，不是单个日历事件。节选未证明存在按事件 ID 读取单个事件的工具，因此未扩展事件对象。
- 未实现写操作，也未实现搜索、分页或跨对象链接。
