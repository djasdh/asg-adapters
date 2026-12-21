# Frenchie 文档与媒体处理适配器

- 适配器 ID：`frenchie-fbd36036`
- 上游：`io.github.Lab94/frenchie-skill`，npm 包 `@lab94/frenchie@0.8.1`，仓库 `Lab94/frenchie-skill`
- 上游文档给出的托管 MCP 地址：`https://mcp.getfrenchie.dev`（Streamable HTTP）
- 上游能力：OCR、音视频转写、文档提取、图片生成

## 对象与调用方式

| 对象类型 | 地址格式 | 调用的上游工具 | 数据含义 |
| --- | --- | --- | --- |
| `file` | `frenchie-fbd36036@file=<URL 编码的 HTTPS 地址>` | `extract_to_markdown` | PDF、DOCX、XLSX、CSV、PPTX 等文档提取出的 Markdown |
| `image` | `frenchie-fbd36036@image=<URL 编码的 HTTPS 地址>` | `ocr_to_markdown` | 对图片做 OCR 得到的 Markdown；不是图片生成结果 |
| `transcript` | `frenchie-fbd36036@transcript=<URL 编码的 HTTPS 地址>` | `transcribe_to_markdown` | 音频或视频的 Markdown 转写结果 |

解析对象时，适配器从地址中解码源 URL，只把 `source_url` 传给对应工具。上游文档明确说明 OCR、转写和文档提取可直接使用公开 HTTPS URL 或已获授权的 Drive 链接；本适配器不接受本地文件路径，也不调用 `upload_file` 或 `generate_image`。

每次 `resolve` 都会重新调用上游处理，可能消耗账户额度，且结果不保证缓存一致。对象地址表示“源 URL + 处理方式”，而不是上游持久化记录 ID。

## 凭据要求与部署

所有上述工具都需要 Frenchie API Key，未发现无需凭据即可读取的公开对象或搜索接口。请先在 `https://getfrenchie.dev/dashboard/api-keys` 创建以 `fr_` 开头的密钥；首次注册按上游说明赠送 100 积分。

`gateway.yaml` 使用托管 HTTP 端点，并只通过环境变量注入认证头：

```text
FRENCHIE_API_KEY=Bearer fr_你的密钥
```

网关对 `Authorization: env:FRENCHIE_API_KEY` 做值替换，因此环境变量中应填写包含 `Bearer ` 前缀的完整请求头值，而不是只填 `fr_...`。不要将密钥写入 YAML、仓库或日志。部署时需保证网关进程能读取该环境变量，并允许访问 `https://mcp.getfrenchie.dev`。

也可改用上游 npm 包的 stdio 方式，但本适配器未采用该方式：上游说明较新版本的 stdio 响应偏向元数据，完整结果可能写入本地 `.frenchie/` 文件，而适配器只通过 `ctx.mcp.call` 读取上游，无法据此稳定取回结果。

## 已实现与未实测

- 已依据上游包元数据确认工具名 `extract_to_markdown`、`ocr_to_markdown`、`transcribe_to_markdown`，并依据 README 确认 `source_url` 用于公开 HTTPS URL 或已授权 Drive 链接。
- 未在凭据环境下实际调用上游；托管端点对各工具返回的 `structuredContent`、文本内容及错误格式未实测。适配器优先读取 `structuredContent`，否则尝试解析文本 JSON，再否则视为 Markdown 文本。
- 未提供搜索能力：现有材料没有给出可验证的上游搜索工具或查询参数。
- 图片生成返回短期有效的 `imageUrl`，不适合作为可冷启动、可重复解析的对象引用，因此未映射为对象。
- 认证失败或上游错误会抛出异常，不会伪装成业务对象；常见未授权错误标记为 `OBJECT_AUTH_REQUIRED`。
