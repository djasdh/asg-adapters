# jackal-alpha-data-05b8e601

## 上游

- MCP 服务：`https://mcp.apify.com`
- 来源项目：`jackalalpha/apify-actor-examples`
- 固定使用的 Apify Actor 工具：
  - `jackalalpha/email-verifier-lite`：邮箱格式、DNS 与已知风险模式验证。
  - `jackalalpha/docs-to-markdown`：公开文档链接转换为 Markdown。
  - `jackalalpha/career-site-jobs-scraper`：从公开招聘页抓取职位记录。
- 上游 MCP 工具名按 Apify 约定映射为 `jackalalpha--email-verifier-lite`、`jackalalpha--docs-to-markdown`、`jackalalpha--career-site-jobs-scraper`。

## 对象

### email

对单个邮箱地址进行验证，引用格式：

`jackal-alpha-data-05b8e601@email=hello@example.com`

调用上游时使用 `emails: [邮箱]`。

### pdf

对公开文档 URL 进行转换并返回转换记录，引用中的 URL 需要编码，例如：

`jackal-alpha-data-05b8e601@pdf=https%3A%2F%2Fwww.w3.org%2FWAI%2FER%2Ftests%2Fxhtml%2Ftestfiles%2Fresources%2Fpdf%2Fdummy.pdf`

调用上游时使用 `startUrls: [{ url }]`，默认由上游转换为 Markdown。

### post

从公开招聘页抓取职位记录，引用格式：

`jackal-alpha-data-05b8e601@post=https%3A%2F%2Fjobs.ashbyhq.com%2Fapify`

建议传入具体职位 URL，以便精确定位。传入职位列表页时，抓取结果可能包含多条职位，此时适配器返回首条职位记录。调用上游时使用 `startUrls: [{ url }]`。

## 凭据与部署

- `gateway.yaml` 将三个上游工具分别绑定为独立的远程 MCP 源。
- 上游执行 Actor 需要 Apify 凭据，网关通过 `Authorization: "env:APIFY_TOKEN"` 读取环境变量 `APIFY_TOKEN`。仓库中不包含任何实际凭据。
- 若 `APIFY_TOKEN` 缺失或无效，适配器会将上游的 401/403 或认证类错误映射为 `OBJECT_AUTH_REQUIRED`。
- 每次运行同时传入 `maxTotalChargeUsd: 0.1` 作为单次调用费用上限。
- 当前适配器不提供 `search` 能力，仅提供上述三个对象的 `resolve`。

## 响应解析与错误

- 优先读取 MCP 的 `structuredContent`；若其中只包含运行元数据或为空，则从 `content[].text` 中解析 JSON。
- 支持数组、`items`、`datasetItems`、`results`、`data` 等数据集条目包装。
- 找不到目标记录时抛出 `OBJECT_NOT_FOUND`；引用格式或 URL 无效时抛出 `OBJECT_INVALID_REF`。

## 未实测说明

本适配器未使用真实 Apify 账户和 `APIFY_TOKEN` 进行端到端实测。工具名、Actor 输入字段和返回结构依据仓库 README、Apify MCP 的远程工具命名规则以及上述 Actor 的公开用途进行映射；上线前应使用有效凭据验证三个 Actor 的实际输入字段和数据集输出结构。
