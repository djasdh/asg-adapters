# MOS Systems 只读适配器

## 上游与地址

- 上游项目：`MOS-Systems/mos-systems-mcp`，适配器 ID：`mos-systems-7a543536`。
- 上游产品：MOS Systems，瑞士中小企业业务软件。
- 官方 MCP 端点：`https://mos-systems.ch/mcp`（Streamable HTTP）。
- 公开文档配置：`https://mos-systems.ch/mcp/docs`，无需登录。
- CRM 配置：`https://mos-systems.ch/mcp/crm`，需要 `contacts:read`。
- 项目配置：`https://mos-systems.ch/mcp/projekte`，需要 `projects:read`。
- 官网：`https://mos-systems.ch`，支持邮箱：`support@mos-systems.ch`。

本适配器只读，不绑定创建、删除、聊天或 Webhook 写工具。

## 对象与引用

| 类型 | 引用示例 | 上游工具 | 凭据 |
| --- | --- | --- | --- |
| `contact` | `mos-systems-7a543536@contact=123` | `mos_contact_get` | 需要 |
| `contacts` | `mos-systems-7a543536@contacts?q=Muster&limit=20` | `mos_contacts_search` | 需要 |
| `project` | `mos-systems-7a543536@project=123` | `mos_project_get` | 需要 |
| `projects` | `mos-systems-7a543536@projects?status=in_progress` | `mos_projects_list` | 需要 |
| `document` | `mos-systems-7a543536@document=mos_module%2Fmcp%2Fmodul_mcp.md` | `mos_docs_read` | 不需要 |

- `document` 使用 URL 编码后的文档 ID。示例 ID 来自上游 README 中公开的 MOS 文档地址，可在未配置任何凭据时尝试读取。
- `contacts` 支持 `q`、`limit`（1–100）和 `offset`；`projects` 支持 `status`、`limit`（1–100）和 `offset`。
- 集合返回的 `data.items` 为 `{ ref, text }` 引用记录；适配器根据上游分页字段生成 `links.next` 和 `links.prev`，并保留原查询条件。
- 联系人和项目的数字示例 `123` 来自上游共享 ID 字段说明中的门户示例，仅表示格式，未确认该记录实际存在。

## 凭据与部署

`gateway.yaml` 中 CRM 和项目工具使用环境变量占位符：

```text
MOS_SYSTEMS_AUTHORIZATION
```

该变量的值必须是完整的 HTTP Authorization 头值，格式为 `Bearer <凭据>`，由部署环境注入，不要写入仓库或聊天。可使用在 MOS Developer Portal（`https://mos-systems.ch/apps/developer`）生成的 API-Key，或由外部 OAuth 2 客户端取得的访问令牌。上游说明 API-Key 与 OAuth 均要求相应账号已开通 `MOS.API` 模块；API-Key 还需要 `contacts:read`、`projects:read` 等对应权限。

本适配器不实现 OAuth 浏览器授权、动态客户端注册或刷新令牌流程；如使用 OAuth，需要在网关之外取得并更新有效访问令牌后写入上述环境变量。没有该变量时，联系人及项目读取会因上游缺少 Authorization 头而失败，适配器会返回 `OBJECT_AUTH_REQUIRED` 或上游错误。

文档工具绑定到无需登录的 `/mcp/docs`，不发送 Authorization 头。网关直接通过远端 HTTP 访问上游，不需要安装 npm 包或启动本地进程。将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 片段部署到 ASG 0.6.2 网关，并确保环境变量已注入即可。

## 未实测说明

本适配器基于上游公开 README、`server.json` 及仓库节选编写，未连接真实 MOS Systems MCP 进行端到端实测。对象工具名取自公开权限表；`mos_docs_read` 名称及参数按公开文档工具说明推断，联系人搜索的 `q` 参数沿用仓库中旧版工具的公开 Schema。上游实际返回包络可能因版本变化而不同，适配器会对常见 `structuredContent`、JSON 文本及 `data`/`items` 包装做解析，并在失败时抛出带 `code` 的错误。若上游调整工具名、参数或返回结构，需要以实际 MCP Schema 更新配置与解析逻辑。
