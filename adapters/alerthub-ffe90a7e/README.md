# AlertHub 单源适配器（alerthub-ffe90a7e）

## 上游与身份

- 平台：AlertHub
- MCP Registry 标识：`io.github.alerthubio/mcp-server`
- 仓库：`alerthubio/mcp-server`，固定 revision：`759b02eb87830cffca9de9e330ebb9b5dc783c61`
- 上游版本：`1.0.3`
- 官方托管地址：`https://alerthub.io/mcp`，为 Streamable HTTP；仓库 README 说明托管入口使用 OAuth 2.1 浏览器授权
- 适配器标识：`alerthub-ffe90a7e`（与平台名 AlertHub 分开）

## 已适配能力

只使用上游只读工具，未调用 `send_alert`、`schedule_alert` 等写操作。

- `alert`：`alerthub-ffe90a7e@alert=<1-20>`
  - 表示 `list_recent_events` 最近事件列表中的第 N 条，1 为最新，单次最多 20 条。
  - 解析时用 `limit=index` 冷启动读取并取对应位置，不依赖此前搜索或会话。
  - 该地址是最近事件位置快照，会随新事件变化，不是永久事件 ID。
- `channel`：`alerthub-ffe90a7e@channel=<URL 编码的 profile 名称>`
  - 对应 `list_profiles` 返回的通知 profile，可按名称用于 `profile` 参数。
  - 解析时调用 `list_profiles`（`limit=20`、`defaults=true`），按 `profile.name` 精确匹配。
  - 上游单次最多返回 20 个 profile，且 README 标注为 older first；超出范围的 profile 可能暂时不可寻址。
  - 示例 `default` 来自 README 对默认 profile 名称的说明。

未声明 `email`：当前材料中可查证的只读工具没有把邮箱地址或收件人作为独立对象暴露；Email 是 AlertHub 的通知渠道类型，不伪造对应对象。也未声明搜索能力，因为上游没有已查证的全文搜索接口。

## 部署与凭据

`gateway.yaml` 使用上游固定的 OCI 镜像 `ghcr.io/alerthubio/mcp-server:v1.0.3`，通过 `docker run -i` 的 stdio 方式启动，并为 `list_recent_events`、`list_profiles` 各绑定一个独立实例。

需要运行环境具备 Docker，并能拉取上述镜像；需设置两个环境变量：

- `ALERTHUB_USER_ID`：AlertHub User ID，必填
- `ALERTHUB_API_KEY`：AlertHub API Key（`X-API-KEY`），必填且应保密

配置文件中仅使用 `env:ALERTHUB_USER_ID`、`env:ALERTHUB_API_KEY` 占位，不含实际凭据。所有已声明对象的读取都需要有效账号凭据，没有可验证的匿名公开读取示例。

官方托管地址 `https://alerthub.io/mcp` 也真实存在，但 README 说明其需要 OAuth 2.1 授权；本片段的 `gateway.yaml` 未配置 OAuth，因此默认走带 API Key 的本地容器 stdio 路径。

## 未实测情况

- 本适配器依据给定的固定材料和上游 README 编写，未使用真实账号、未实际执行工具调用、未拉取或启动容器、未验证 OAuth 登录。
- 材料未提供 `list_recent_events` 与 `list_profiles` 的完整输出 JSON Schema；实现解析 MCP `structuredContent` 或文本 JSON，并在常见包装字段 `events`、`profiles`、`items`、`results`、`rows`、`data` 中查找数组。
- `channel` 匹配依赖上游 profile 对象包含 `name` 字段；`alert` 位置依赖最近事件列表顺序。若实际响应结构与文档假设不同，会返回明确的错误码而不是伪造数据。
- 未验证是否存在无需凭据的公开动态数据。
