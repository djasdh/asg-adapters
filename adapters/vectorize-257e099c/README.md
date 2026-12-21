# Vectorize 单源适配器（vectorize-257e099c）

## 上游

- 服务：Vectorize MCP，官方仓库 `clipartinc/vectorize-mcp`，服务端版本 `1.3.1`。
- 地址：`https://vectorize.com/api/mcp`，Streamable HTTP、无状态 JSON-RPC；`GET` 返回 405，应使用 `POST`。
- 能力来源：仓库 README 的工具表。该表描述了工具用途，但没有贴出各工具的完整输入 Schema。
- 本适配器不提供搜索。上游文档没有公开索引或关键词检索工具，只支持按确切 URL 读取或处理。

## 对象与调用映射

所有引用都以 `vectorize-257e099c@` 开头，URL 部分必须使用 `encodeURIComponent` 编码。`resolve` 只接受下表格式，不需要先搜索或列举工具。

| 对象类型 | 引用格式 | 上游原生工具 | 传给工具的字段 |
| --- | --- | --- | --- |
| `image` | `vectorize-257e099c@image=<编码后的公开图片 URL>` | `vectorize_image` | `image_url` |
| `screenshot` | `vectorize-257e099c@screenshot=<编码后的公开网页 URL>` | `screenshot_url` | `url` |
| `pdf` | `vectorize-257e099c@pdf=<编码后的公开网页 URL>` | `url_to_pdf` | `url` |
| `transcript` | `vectorize-257e099c@transcript=youtube:<编码后的 YouTube URL>` | `get_youtube_transcript` | `url` |
| `transcript` | `vectorize-257e099c@transcript=media:<编码后的公开音视频 URL>` | `transcribe_media` | `url` |

返回结果按以下方式规范化：

- 上游返回 `structuredContent` 对象时，作为 `data` 原样返回。
- 纯文本内容若能解析为 JSON 对象，作为 `data` 返回；否则返回 `{ "text": "..." }`。
- 图片内容返回 `{ "images": [{ "mimeType", "data", "uri" }] }`。
- 资源或资源链接内容返回 `{ "resources": [...] }`。
- 上游 `isError`、空结果或无法解析的返回都会抛出错误，不会被包装成正常对象。

错误码：

- `OBJECT_INVALID_REF`：地址前缀、URL 编码或 URL 协议无效。
- `OBJECT_AUTH_REQUIRED`：上游提示 401、403、未授权、缺少 API Key 等。
- `OBJECT_NOT_FOUND`：上游提示 404 或资源不存在。
- `OBJECT_FETCH_FAILED`：其他上游错误，或成功响应中没有可解析数据。

## 部署

1. 将 `index.mjs` 作为扩展入口部署，`asg-extension.json` 中的 `entry` 已指向该文件。
2. 将 `gateway.yaml` 的内容合并到网关配置。它只注册本适配器的五个 MCP 来源和扩展绑定，不覆盖其他扩展。
3. 五个来源都是远端 `http` 传输，不需要本地安装 npm 包或启动子进程。

## 凭据要求

- 五个工具都调用需要登录的 Vectorize 托管服务，必须提供 API Key。
- 环境变量 `VECTORIZE_API_KEY` 的值必须是完整的 Authorization 头值，即 `Bearer vz_live_...` 形式，包含 `Bearer ` 前缀。`gateway.yaml` 只写 `env:VECTORIZE_API_KEY` 占位符。
- API Key 在 Vectorize 控制台创建：<https://vectorize.com/dashboard/api-keys>。
- README 提到免费月度额度，超额后可能使用 token；适配器不假设额度存在，也不调用 `get_credits` 或任何写操作。
- 仓库和本文件均不包含真实凭据。

## 未实测情况

- 交付时没有可用的 Vectorize API Key，因此所有工具均未进行真实网络调用；示例 URL 只用于展示可解析的引用格式，不保证目标内容当前可访问或仍可处理。
- 上游 README 未提供工具级输入 Schema；上表字段名依据其工具说明和参数语义选定。若线上 Schema 使用不同字段名，应以真实 `tools/list` 结果修正。
- 超时时间、错误文本分类和输出规范化均是防御性实现，尚未针对线上真实响应验证。
