# PrintFriendly 网页阅读适配器

适配器标识：`printfriendly-7ed4c0c3`。上游为 PrintFriendly 托管的 Streamable HTTP MCP 服务 `https://mcp.printfriendly.com`。

## 业务能力

### 对象 `page`

读取一个公开网页，返回 PrintFriendly 清理后的正文及相关元数据。

- 业务输入：网页地址，表达为引用 `printfriendly-7ed4c0c3@page=<URL 编码的 http(s) 地址>`。
- 引用示例：`printfriendly-7ed4c0c3@page=https%3A%2F%2Fexample.com`。
- 可定位地址：`page=https%3A%2F%2Fexample.com`。
- 业务输出：`type` 为 `page`，`data` 中包含 `sourceUrl`，并保留上游返回的正文与元数据。

输出解析规则：

1. 上游成功返回非空 `structuredContent` 时，保留其中的字段，并附带 `sourceUrl`。
2. 没有结构化内容时，读取 MCP 文本内容；若文本是 JSON 对象则展开，否则作为 `markdown` 字段返回。
3. 上游错误或没有正文时抛出异常，不返回空对象。

只接受 `http` 和 `https` 地址。引用中的网页地址必须做 URL 编码。

## 上游工具与调用

仅绑定并调用上游工具 `read_page`，参数为 `{ url }`。该调用方式来自材料中给出的 `{"url":"https://example.com"}` 示例。

错误映射：

- 引用格式或地址无效：`OBJECT_INVALID_REF`。
- 上游提示未授权、密钥缺失、密钥错误、401/403 等：`OBJECT_AUTH_REQUIRED`。
- 其他上游错误、异常、无正文或无效响应：`OBJECT_READ_FAILED`。

## 未提供的上游能力

- 未提供搜索。材料中没有搜索类工具，因此清单 `provides` 为空，也不导出搜索运行时。
- 未提供 `create_document`、PDF 或 Word 生成。该工具是消耗额度的生成动作，不是可稳定冷启动读取的只读对象；材料也没有给出其来源字段、标题等完整输入 Schema，下载链接仅有效 48 小时。为避免猜测接口和把动作伪装成对象，本适配器不暴露这些能力。
- 未暴露“保留链接”选项。材料仅说明默认不保留链接，未给出对应参数名，因此始终使用上游默认行为。
- 未暴露 Access Token 或 API 额度对象。材料未提供对应工具或读取 Schema。

## 凭据与部署

需要 PrintFriendly API Key。密钥可在 `https://www.printfriendly.com/me/api-key` 创建，说明称所有套餐均含 14 天试用和 100 个文档额度；每次成功的 `read_page` 调用计为一个文档。

部署时设置环境变量：

```text
PRINTFRIENDLY_API_KEY=<你的 PrintFriendly API Key>
```

`gateway.yaml` 使用上游支持的 `X-API-Key` 请求头，并以 `env:PRINTFRIENDLY_API_KEY` 占位。不要把真实密钥写入仓库或配置文件。

网关会根据 `search.sources.printfriendly_read_page` 启动私有 MCP 绑定，并由扩展 `printfriendly-7ed4c0c3` 引用该来源。`index.mjs` 为单文件 ESM，不需要额外依赖。

## 未实测说明

生成时没有可用的 PrintFriendly API Key，因此没有对 `https://mcp.printfriendly.com` 发起真实网络调用，授权头、额度计费、内容截断和实际响应结构均未实测。

材料没有给出 `read_page` 的完整工具 Schema，也没有列出标题、作者、日期、字数在响应中的精确键名。实现只依据公开材料中的工具名、`url` 输入示例及“返回 Markdown 和元数据”的描述，对结构化结果原样保留，对纯文本结果放入 `markdown` 字段。若上游实际返回结构不同，需根据真实响应调整字段归一化逻辑。
