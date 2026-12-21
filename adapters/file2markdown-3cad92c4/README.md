# file2markdown-3cad92c4

## 身份与范围

- 适配器 ID：`file2markdown-3cad92c4`。
- 上游平台身份：MCP 服务器 `ai.file2markdown/file2markdown`，版本 `1.2.0`，远端地址为 `https://mcp.file2markdown.ai/mcp`。
- 适配器身份与上游平台身份分离；网关 `extensions` 下的键严格使用适配器 ID `file2markdown-3cad92c4`。
- 本适配器只提供“按公开 URL 读取并转换文档”的业务原子能力，不复制创建任务、用量查询、格式列表或批量转换等上游工具。

## 业务输入

调用 `resolve(address, options, ctx)`，地址格式为：

```text
file2markdown-3cad92c4@<type>=url=<encodeURIComponent(公开的 http 或 https URL)>
```

支持的 `<type>`：

| 类型 | 含义 | 示例地址 |
|---|---|---|
| `document` | 公开网页或文档 URL 的转换结果 | `file2markdown-3cad92c4@document=url=https%3A%2F%2Fexample.com%2F` |
| `email` | 公开 `.eml` 或 `.msg` 邮件文件 URL 的转换结果 | `file2markdown-3cad92c4@email=url=https%3A%2F%2Fraw.githubusercontent.com%2Fnodemailer%2Fmailparser%2Fmaster%2Ftest%2Ffixtures%2Femail.eml` |
| `pdf` | 公开 PDF 文件 URL 的转换结果 | `file2markdown-3cad92c4@pdf=url=https%3A%2F%2Fwww.w3.org%2FWAI%2FER%2Ftests%2Fxhtml%2Ftestfiles%2Fresources%2Fpdf%2Fdummy.pdf` |

输入约束：

- URL 必须经过 `encodeURIComponent` 编码后放入 `url=` 之后。
- 仅接受 `http:` 或 `https:` 协议。
- 类型只是业务语义标记，实际文件格式由上游根据 URL 内容识别；调用者不需要先获取任何内部 ID。

## 业务输出

`resolve` 返回：

```js
{
  type: 'document' | 'email' | 'pdf',
  data: {
    markdown: '...',   // 通常存在
    quality: { ... },  // 上游提供时保留
    truncated: false,  // 上游提供时保留
    // 其他上游返回字段原样保留
  }
}
```

- 上游返回 `structuredContent` 时，直接作为 `data`。
- 上游只在 `content[].text` 返回 JSON 对象时，解析该 JSON 作为 `data`。
- 上游只在 `content[].text` 返回纯 Markdown 时，包装为 `{ markdown: 文本 }`。
- 上游输出可能因 200,000 字符上限被截断；是否截断以上游返回为准。
- 本适配器不生成关联对象引用，不预取后续内容，也不返回 `links`。
- 转换结果只在当次读取中返回；上游声明文件转换后立即删除，不提供历史结果列表或分页。

## 上游工具与中间转换

| 业务能力 | 私有 gateway source | 上游工具 | 传给上游的参数 |
|---|---|---|---|
| 按 URL 读取并转换文档 | `f2m_convert_url` | `convert_url` | `{ url: <解码后的公开 URL> }` |

中间转换全部由 `index.mjs` 完成：

1. 用正则解析 `<type>=url=<encoded>`，拒绝未知类型或缺失 URL 的地址。
2. 对地址中的 URL 执行 `decodeURIComponent`，再用 `new URL` 校验，仅允许 `http`/`https`。
3. 通过 `ctx.mcp.call('f2m_convert_url', { url })` 只读调用上游 `convert_url`。
4. 检查 `result.isError`；根据上游错误文本映射 `OBJECT_AUTH_REQUIRED`、`OBJECT_RATE_LIMITED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`。
5. 从 `structuredContent` 或文本 `content` 中提取业务数据并返回。
6. 地址不合法时抛出带 `OBJECT_INVALID_REF` 的错误。

未暴露的上游工具及原因：

- `list_supported_formats`、`usage_status`：属于平台自省/配额信息，不是本任务要求的文档、邮件或 PDF 业务对象。
- `convert_base64`：需要调用者提供文件字节和文件名，凭证/大文件传输不适合作为可寻址对象；本次只暴露公开 URL 读取。
- `convert_batch`：跨多个对象的批量组合与编排应由 Agent 决定，且上游需要 Pro API key，不作为单个业务原子能力暴露。
- 上游没有搜索工具，因此 manifest 未声明 `provides: ["search"]`，`index.mjs` 也不导出搜索 `engine`。

## 部署

`gateway.yaml` 使用远端 Streamable HTTP，不需要本地 npm 包或 stdio 启动命令：

```yaml
search:
  sources:
    f2m_convert_url:
      type: mcp
      adapter_only: true
      tool: convert_url
      transport:
        type: http
        url: "https://mcp.file2markdown.ai/mcp"
      timeout_ms: 120000
extensions:
  file2markdown-3cad92c4:
    mcp_sources: [f2m_convert_url]
```

- `f2m_convert_url` 仅绑定一个原生工具 `convert_url`，并列入 `extensions.file2markdown-3cad92c4.mcp_sources`。
- `timeout_ms` 设为 120000，为较长文档转换留出时间；网关若配置了更短上限，应按实际环境调整。
- `index.mjs` 中调用的 source 名与 `gateway.yaml` 的 `f2m_convert_url` 一致。

## 凭据要求

- 默认按匿名免费层访问，不需要任何凭据。
- 免费层限制：每个网络 IP 每天 5 次转换；`convert_url` 最大 25 MB；文本型 PDF 最多 300 页；扫描件 OCR、图片 OCR、批量和 2,000 页 PDF 需要 Pro。
- Pro 可选：在 `f2m_convert_url.transport` 下增加请求头，使用网关环境变量占位，不要在 YAML 或代码中写入真实密钥：

```yaml
headers:
  Authorization: "env:FILE2MARKDOWN_API_KEY"
```

- 环境变量 `FILE2MARKDOWN_API_KEY` 的值应为完整请求头值 `Bearer <Pro API Key>`，Pro Key 由上游账户页签发，形如 `f2m_...`。不设置该环境变量时保持匿名访问。
- 本适配器只读取公开 URL，不向调用者索取凭据，也不替代上游完成登录。

## 示例与未实测说明

- 清单中的 `document` 示例指向 `https://example.com/`，`pdf` 示例指向 W3C 的公开测试 PDF，`email` 示例指向公开 GitHub Raw `.eml` 样本；这些地址用于展示可直接引用的地址格式。
- 本次生成未联网调用 `https://mcp.file2markdown.ai/mcp`，因此以下事项未经实测：
  - 上游当前是否允许上述全部示例 URL（尤其是 GitHub Raw 邮件样本）通过格式白名单与抓取限制；
  - `convert_url` 的真实返回是 `structuredContent`、JSON 文本还是纯 Markdown 文本；代码已覆盖这三种常见形态；
  - 免费额度、超时时间及上游错误文本的具体措辞。
- 上线前建议分别用 `document`、`pdf`、`email` 示例实际读取一次，确认响应结构、免费额度和示例可达性；如示例邮件地址失效，可替换为任意可公开访问的 `.eml`/`.msg` URL。
