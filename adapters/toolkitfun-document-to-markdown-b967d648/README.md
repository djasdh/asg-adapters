# ToolkitFun 文档转 Markdown ASG 适配器

## 范围

本适配器只暴露一个业务对象 `document`：给定一个公开的 http(s) 网页或文档 URL，通过 ToolkitFun 转换为 Markdown，并把结果作为文档对象返回。

不提供 `search` 能力：上游 `search_tools` 搜索的是 ToolkitFun 工具目录，不是业务文档或数据集合，不能作为业务搜索源暴露。

## 业务输入

引用格式：

```text
toolkitfun-document-to-markdown-b967d648@document=url=<encodeURIComponent(公开URL)>[&quality=standard|high]
```

参数：

- `url`：必填，公开的 `http` 或 `https` URL，解码后长度不超过 4096。地址中必须使用 `encodeURIComponent` 编码完整 URL，避免 URL 内的 `&` 与可选参数分隔符冲突。
- `quality`：可选，`standard` 或 `high`，默认 `standard`。`high` 对应上游的 Pro 及以上高精度模式，是否可用取决于账号套餐和文档类型。

该地址完全由 URL 和可选质量参数确定，不需要先调用搜索、工具发现或会话初始化即可冷启动读取。

示例引用：

```text
toolkitfun-document-to-markdown-b967d648@document=url=https%3A%2F%2Faiplans.dev%2Fen%2Fguides%2Fmcp-agent-api-cost-guide
```

该 URL 来自上游 README 的 REST 转换示例；当前环境未携带令牌，因此未实际执行转换。

## 业务输出

成功时返回：

```js
{
  type: 'document',
  data: {
    markdown: '...',
    // 上游返回的其他元数据；如 status、jobId 等
  }
}
```

- `data.markdown` 始终存在，是转换后的 Markdown 全文。
- 上游返回的其他字段保留在 `data` 顶层，Schema 允许附加字段。
- 没有 `links`：当前范围内没有可稳定冷启动读取的关联对象类型。

## 上游工具与转换

上游来源使用 ToolkitFun 的托管 Streamable HTTP MCP 端点 `https://toolkit.fun/mcp/doc`，绑定以下两个只读工具：

| 绑定的源键 | 上游工具 | 用途 |
| :--- | :--- | :--- |
| `toolkitfun_document_to_markdown` | `document_to_markdown` | 按公开 URL 转换文档为 Markdown |
| `toolkitfun_document_to_markdown_status` | `document_to_markdown_status` | 当首次转换返回任务 ID 且尚未完成时，查询任务状态 |

转换流程：

1. 从业务地址解析 URL 和 `quality`，校验 URL 协议、长度与编码。
2. 调用 `document_to_markdown`，参数为 `url`、`quality`、`waitForResult: true`、`timeoutMs: 25000`。`waitForResult` 和 `timeoutMs` 是适配器固定的内部调用参数，不要求调用者传入。
3. 优先读取 MCP 的 `structuredContent`；没有时把文本内容尝试解析为 JSON，若文本不是 JSON 则视为原始 Markdown 文本。
4. 若结果对象仍处于 `pending` / `queued` / `running` / `processing` / `in_progress` / `accepted` 状态且带有 `jobId`，最多等待并查询 `document_to_markdown_status` 5 次，每次间隔 1 秒。
5. 从结果顶层或其 `result` / `data` / `output` / `document` / `conversion` 容器中提取 `markdown` 字段；若上游直接返回 Markdown 文本，则规范化为 `{markdown: 文本}`。其余元数据保留。
6. 若最终没有有效的 Markdown 内容，视为上游响应无效，不返回空壳对象。

错误码：

- `OBJECT_INVALID_REF`：地址格式、URL 编码或 URL 协议不合法。
- `OBJECT_AUTH_REQUIRED`：上游返回或抛出认证、令牌、401、403 类错误。
- `OBJECT_NOT_FOUND`：上游返回 404 或未找到类错误。
- `OBJECT_PENDING`：轮询后转换任务仍未完成。
- `OBJECT_INVALID_RESPONSE`：上游返回为空、非文档结果或缺少 Markdown。
- `UPSTREAM_ERROR`：其他上游调用失败。

## 部署

1. 部署本目录中的 `asg-extension.json`、`index.mjs` 和 `gateway.yaml`。
2. 设置环境变量 `TOOLKITFUN_API_TOKEN` 为有效的 ToolkitFun Bearer API Token。`gateway.yaml` 只通过 `env:TOOLKITFUN_API_TOKEN` 引用该密钥，不包含真实凭据。
3. 确保网关所在环境可以访问 `https://toolkit.fun/mcp/doc`。
4. 适配器本身没有 npm 依赖，不需要安装额外包或启动本地 MCP 进程。

`gateway.yaml` 中两个源虽然共用同一上游端点和令牌，但分别绑定一个原生工具，并标记为 `adapter_only: true`，只通过 `extensions` 中的本适配器暴露。

## 凭据与配额

ToolkitFun MCP 服务要求认证。根据上游服务卡，认证方式为 `Authorization: Bearer <API Token>`，也支持 OAuth 2.1；本适配器的网关片段使用静态 Bearer 令牌，需要从 `https://toolkit.fun/app#api` 获取令牌。OAuth 流程未在网关片段中配置。

因此不存在真正“无凭据即可成功读取”的示例：示例地址格式有效、URL 来源有文档依据，但实际读取必须配置 `TOOLKITFUN_API_TOKEN`，并受账号的转换配额、文件大小和高精度模式套餐限制。

## 未实测与限制

- 未进行真实网络调用测试。上游服务卡没有提供成功响应的完整 JSON Schema；适配器对 `structuredContent`、JSON 文本、原始 Markdown 文本及若干嵌套容器做了兼容解析。若实际成功载荷结构不同，可能需要调整提取逻辑。
- 仅支持以公开 URL 冷启动转换。`document_to_markdown` 还支持 `contentBase64` 和 `contentText`，但这两类输入需要调用者临时上传内容，无法从稳定引用冷启动恢复，因此未暴露为对象地址。
- 未声明 `pdf` 和 `table` 对象：`pdf_to_excel` 只接受 Base64 PDF 内容并把表格导出为 JSON、CSV 或 Base64 XLSX，没有 URL、文档 ID 或任务 ID 形式的冷启动读取入口；适配器不保存上传内容，无法把“PDF 中的表格”作为稳定引用对象提供。按 URL 转换 PDF 为 Markdown 的能力已由 `document` 对象覆盖，不重复声明 `pdf` 对象。
- `search_tools`、`get_tool`、`run_tool` 和 `balance` 属于工具目录、元调用和账户配额接口，不是业务数据对象，也未暴露。
