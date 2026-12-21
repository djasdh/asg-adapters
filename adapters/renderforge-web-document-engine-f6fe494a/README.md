# RenderForge 网页与文档引擎适配器

适配器 ID：`renderforge-web-document-engine-f6fe494a`。平台来源与适配器身份分开记录：上游是 RenderForge Web & Document Engine（MCP 注册名 `io.github.PappyDev/renderforge`），本适配器只负责把少量可独立寻址的业务对象映射到其只读 MCP 工具。

## 上游与地址

- 上游仓库：`PappyDev/renderforge-api-docs`
- 上游 MCP 地址：`https://renderforgeapi.com/mcp`，传输方式为 Streamable HTTP
- 上游版本：`1.2.1`
- 官方文档中给出的工具均为读取或生成型操作；本适配器只调用其中四个工具，不调用任何写操作。

| 对象 | 地址格式 | 上游工具 | 返回内容 |
| --- | --- | --- | --- |
| `document` | `renderforge-web-document-engine-f6fe494a@document=<URL编码后的HTTP(S)地址>` | `url_to_markdown` | 网页 Markdown、标题等；纯文本响应归一化为 `{markdown}` |
| `contact` | `renderforge-web-document-engine-f6fe494a@contact=<URL编码后的HTTP(S)地址>` | `extract_contacts` | 网页中提取的邮箱、电话、社交资料及联系/关于页面，字段保持上游原样 |
| `email` | `renderforge-web-document-engine-f6fe494a@email=<邮箱或URL编码后的邮箱>` | `verify_email` | 邮箱语法、分类、DNS 邮件记录及相关域名 RDAP 信息，字段保持上游原样 |
| `pdf` | `renderforge-web-document-engine-f6fe494a@pdf=<URL编码后的HTTP(S)地址>` | `html_to_pdf` | 由网页渲染得到的 Base64 PDF，字段保持上游原样；响应可能很大 |

地址示例：

```text
renderforge-web-document-engine-f6fe494a@document=https%3A%2F%2Fexample.com%2F
renderforge-web-document-engine-f6fe494a@contact=https%3A%2F%2Fexample.com%2F
renderforge-web-document-engine-f6fe494a@email=user%40example.com
renderforge-web-document-engine-f6fe494a@pdf=https%3A%2F%2Fexample.com%2F
```

`document`、`contact`、`pdf` 的取值应把完整 URL 作为单个组件做百分号编码；直接传入以 `http://` 或 `https://` 开头的原始 URL 也会被接受。以上 `example.com` 与 `user@example.com` 仅用于说明格式，本适配器不预置它们的抓取结果。

## 部署

将 `index.mjs`、`asg-extension.json` 放入扩展目录，并把 `gateway.yaml` 的片段合并到网关配置。四个上游工具分别绑定为独立的 MCP 源，全部通过远端 HTTP 连接同一个 RenderForge MCP 地址。无需本地 Node 包或 `npx`。

每个 `resolve` 都会直接使用地址中的 URL 或邮箱调用一次上游工具，不依赖之前的搜索、工具列表、会话或对话，因此已知地址可以冷启动读取。

## 凭据要求

在网关进程环境中设置 `RENDERFORGE_API_KEY`，值为 RenderForge API Key 或 Polar license key。网关通过 `X-API-Key` 请求头发送该值；该变量名只是占位，不在任何交付文件中保存实际凭据。

上游 README 同时宣称每个 IP 每天提供 5 次免费工具调用、可能无需 API key，但本配置固定发送 `X-API-Key`。是否需要付费凭据、免费额度是否适用于 MCP 入口，均以上游实际策略为准。若上游返回鉴权、401/403 或额度相关错误，适配器会尽量标记为 `OBJECT_AUTH_REQUIRED`；其他上游错误标记为 `OBJECT_UPSTREAM_ERROR`。

## 解析与错误

- 优先读取 MCP 的 `structuredContent`；没有时尝试把文本内容解析为 JSON 对象。
- `url_to_markdown` 的纯文本 Markdown 响应会被包装为 `{markdown}`，并要求 Markdown 非空。
- `html_to_pdf` 要求返回对象中至少有一个顶层字符串是 Base64 PDF（以 `JVBERi` 开头）或 `data:application/pdf;base64,` 数据地址；找不到时抛出 `OBJECT_INVALID_RESPONSE`。
- 地址缺失、URL 不是 HTTP(S) 或邮箱格式无效时抛出 `OBJECT_INVALID_REF`。
- 上游 MCP 返回 `isError` 时抛出错误，不把错误文本当作对象数据。
- 没有声明 `links`：这些工具返回的是单次网页提取或校验结果，文档中没有可验证的独立关联对象标识。

## 未实测与限制

- 交付前没有向 `https://renderforgeapi.com/mcp` 发起真实请求，也没有设置任何真实 API key；四个工具的名称、用途和地址来自提供的公开注册信息与 README 节选。
- 未取得四个工具的完整输入 Schema。实现按 README 描述使用 `url_to_markdown({url})`、`extract_contacts({url})`、`verify_email({email})`、`html_to_pdf({url})`；若线上工具的参数名与节选描述不同，需要以实际 Schema 修正。
- `contact`、`email`、`pdf` 的业务字段名未在材料中逐一列出，因此 Schema 使用开放式对象并原样保留上游数据；`pdf` 的 Base64 探测也只覆盖顶层字符串字段。
- 未实现搜索能力：上游公开材料没有提供可验证的搜索工具或搜索参数，不把网页抓取或邮箱验证伪装成搜索。
- `pdf` 返回 Base64 数据，可能触发网关或客户端的消息大小限制；大页面请直接在网关侧调整超时或改用其他专用工具。
- `doc_to_markdown`、`website_screenshot`、`detect_tech_stack`、`seo_audit`、`extract_tables`、`sec_filings`、`parse_invoice`、`market_data` 等工具未在本适配器中声明对象，因为当前只交付 `document`、`contact`、`email`、`pdf` 四类可查证对象。
- 上游页面与配额策略可能变化；部署后应以真实响应验证字段和错误码。
