# Plainprobe 数据适配器

适配器 ID：`plainprobe-data-via-apify-7a0c31e8`。

## 上游与地址

- 上游：Plainprobe 数据工具，经 Apify 官方 MCP 服务提供。
- 上游地址：`https://mcp.apify.com`，并通过 `tools=` 查询参数仅启用本适配器使用的三个 Actor 工具。
- 工具：`plainprobe/company-enrichment-by-domain`、`plainprobe/document-to-markdown`、`plainprobe/youtube-transcript-ai`。
- 适配器只读，只通过 `ctx.mcp.call` 调用上述工具，不调用写操作，也不依赖之前的搜索、工具列表或会话。

## 对象

| 类型 | 标识 | 说明 | 上游工具 |
|---|---|---|---|
| `company` | 域名，如 `stripe.com` | 公司资料；返回字段以工具实际输出为准 | `plainprobe/company-enrichment-by-domain` |
| `pdf` | HTTP(S) 文档 URL，建议 URL 编码 | 将文档转换为 Markdown；也适用于工具支持的其他文档格式 | `plainprobe/document-to-markdown` |
| `transcript` | 11 位 YouTube 视频 ID，或常见 YouTube 视频链接 | YouTube 视频文字记录 | `plainprobe/youtube-transcript-ai` |

地址示例：

- `plainprobe-data-via-apify-7a0c31e8@company=stripe.com`
- `plainprobe-data-via-apify-7a0c31e8@pdf=https%3A%2F%2Fexample.com%2Freport.pdf`
- `plainprobe-data-via-apify-7a0c31e8@transcript=dQw4w9WgXcQ`

每个对象地址都可直接冷启动读取，不需要先执行搜索。适配器会把文档链接或 YouTube 链接规范化为上游调用参数。未声明搜索结果对象，因为现有材料没有给出可证实的搜索工具输入/输出 Schema。

## 凭据要求

所有三个工具都需要 Apify API Token，没有匿名可用的公开对象。

在网关运行环境中设置 `APIFY_TOKEN`。`gateway.yaml` 使用 `Authorization: "env:APIFY_TOKEN"`，因此该环境变量的值应包含认证方案前缀，格式为 `Bearer <Apify API Token>`，不要把真实令牌写入仓库或配置文件。

上游按 Apify 的计费规则收费；失败调用是否计费以上游为准。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 作为同一扩展部署，入口保持 `index.mjs`。
2. 将 `gateway.yaml` 片段合并到网关配置，并在网关进程环境中提供 `APIFY_TOKEN`。
3. 确保网关可访问 `https://mcp.apify.com`，然后加载或重启网关。
4. 用上述对象示例验证连接。无需安装依赖。

## 错误与限制

- 地址或标识格式错误时返回 `OBJECT_INVALID_REF`。
- 上游明确报告认证问题时返回 `OBJECT_AUTH_REQUIRED`；未找到时返回 `OBJECT_NOT_FOUND`。
- 其他上游失败返回 `OBJECT_UPSTREAM_ERROR`。
- 响应优先读取 `structuredContent`，否则尝试解析文本内容中的 JSON；纯文本会放入对应字段（`markdown`、`transcript` 或 `company`）。

## 未实测情况

本交付未使用真实 Apify 令牌联网实测。提供的材料包含工具名称、用途说明和服务清单，但没有附上三个工具完整的输入、输出 JSON Schema。实现按 Apify 单 Actor 工具直接传参的约定传入 `domain` 或 `url`，并对响应形态做了兼容解析；若线上工具要求不同参数名或返回结构发生变化，应以实际工具 Schema 为准调整 `index.mjs`。
