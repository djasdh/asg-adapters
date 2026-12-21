# ByeFine ASG 适配器（byefine-a03aaa0f）

## 上游与地址

- 上游：ByeFine MCP，注册表标识 `com.byefine/byefine`，仓库 `ByeFine/byefine-mcp`，版本 `1.1.6`，修订 `8c91299cd0e8fa9632bad752424f081b3c3765a8`。
- 地址：`https://byefine.com/api/mcp`。
- 传输：远端 Streamable HTTP，不使用 stdio，也不需要安装 npm 包。
- 文档依据：注册表元数据及上游 README 中列出的只读工具说明。未绑定 `go_ahead`、`check_notice` 等写操作或需要文件上传的工具。

## 对象与搜索

### `byefine-a03aaa0f@file=guides`

公开指南目录，无凭据可读取，调用 `list_guides`。返回 ByeFine 当前发布的指南条目，包含 slug、标题、摘要及上游返回的链接。

### `byefine-a03aaa0f@file=<guide-slug>`

单篇公开指南，调用 `get_guide`，参数为 `slug`。slug 可先从 `file=guides` 目录或搜索结果的 `ref` 中取得。已知 slug 可直接冷启动读取，不依赖之前的搜索。

### `byefine-a03aaa0f@ticket=<case-id>`

ByeFine 账户中的停车罚单申诉个案，调用 `get_case`，参数为 `case_id`。**需要凭据**：在网关中为 `byefine_a03aaa0f_get_case` 设置环境变量 `BYEFINE_API_KEY`，值为用户在 ByeFine 账户页创建的 API 密钥。未设置或密钥无权访问时，适配器会返回 `OBJECT_AUTH_REQUIRED`。清单中的 `ticket=case-id` 只是格式示例，不是真实案件号；真实案件号来自用户自己的 ByeFine 账户。

### 搜索 `gateway.search:byefine-a03aaa0f`

调用 `search_guides`，查询参数为 `query`，不需要 API 密钥。搜索结果只返回可解析的 `byefine-a03aaa0f@file=<slug>` 引用；文本会压缩为单行。`options.recallLimit` 在本地截断结果，默认 5 条，最大 20 条。

## 部署

将 `gateway.yaml` 片段合并到网关配置。四个 MCP 源分别绑定 `search_guides`、`get_guide`、`list_guides` 和 `get_case`，并全部放入 `extensions.byefine_a03aaa0f.mcp_sources`。

- 公开指南和搜索源不发送 `Authorization`，不要求密钥。
- 仅 `get_case` 源使用 `Authorization: env:BYEFINE_API_KEY`。
- 若网关要求所有被引用环境变量在启动时存在，请先在部署环境中提供 `BYEFINE_API_KEY`；不要将真实密钥写入 YAML 或本说明。

## 凭据要求

- `file=guides`、`file=<guide-slug>`、搜索：无需凭据。
- `ticket=<case-id>`：需要有效的 ByeFine API 密钥，或在上游支持的其他登录方式；ASG 网关路径只配置 Bearer API 密钥。
- 本文件不包含任何实际密钥。

## 未实测与限制

- 本次编写未实际调用 `https://byefine.com/api/mcp`，因此未验证线上工具 Schema、返回字段和真实案件读取。
- 参数名按上游公开工具说明适配：`get_guide` 使用 `slug`，`get_case` 使用 `case_id`，`search_guides` 使用 `query`。若线上 Schema 使用其他字段名，需要在部署前调整。
- 响应解析兼容 `structuredContent`、JSON 文本和纯文本指南；指南目录兼容常见的结果数组字段。无法识别响应时会明确报错，不会把工具错误或空壳数据当作对象。
- 未实现分页；`list_guides` 返回的完整目录直接作为 `file=guides` 的数据。
- 仅只读；未绑定 `go_ahead`、`check_notice`、违停代码查询和期限计算工具。
- 上线前建议用真实指南 slug 验证单篇读取，并用真实 `BYEFINE_API_KEY` 验证 `ticket` 读取及无密钥时的 `OBJECT_AUTH_REQUIRED` 行为。
