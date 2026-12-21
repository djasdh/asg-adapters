# ASG 扩展：MarkItDown 文档转 Markdown

## 身份与范围

- 适配器 ID：`markitdown-document-to-markdown-9201b76e`
- 上游服务：`io.github.quickdraw84/markitdown-mcp`，版本 `0.1.0`
- 平台来源：Apify 托管的 MCP 服务；代码仓库为 GitHub 上的 `quickdraw84/markitdown-mcp`
- 业务定位：给定一份公开文档的 `http/https` URI，返回该文档转换后的 Markdown 文本

本扩展只提供 `document` 一种对象，不提供搜索能力，也不声明 `provides: ["search"]` 或搜索入口。上游的文档转换工具不是关键词搜索；材料中的 `model`、`pdf` 也没有足够证据表明应作为独立业务对象暴露，因此不为其生成对象或示例。PDF 是 `document` 可接受的输入格式之一，不另设重复的 `pdf` 类型。

## 业务输入

对象引用格式：

```text
markitdown-document-to-markdown-9201b76e@document=<URL 编码的文档 URI>
```

可直接使用的示例：

```text
markitdown-document-to-markdown-9201b76e@document=https%3A%2F%2Fexample.com%2F
```

解析规则：

1. 地址必须匹配 `document=<内容>`。
2. 对 `<内容>` 做一次 `decodeURIComponent`。
3. 解码结果必须是合法的绝对 `http` 或 `https` URI。
4. 其他协议，例如 `file:`、`data:`，在适配器入口直接拒绝，错误码为 `OBJECT_INVALID_REF`。

调用者只需提供这个业务引用，不需要先获取任何内部 ID、工具名或会话信息。同一个引用可以直接冷启动读取，不依赖之前的搜索或对话。一次读取只转换一份文档；批量转换由 Agent 多次调用完成。

## 业务输出

`resolve` 返回 `document` 对象，`data` 结构如下：

```json
{
  "uri": "https://example.com/",
  "markdown": "# Example Domain\n..."
}
```

- `uri`：经 `URL` 规范化后的文档 URI。
- `markdown`：上游返回的完整 Markdown 文本，去除首尾空白，不截断、不改写正文。

对象不包含 `links`，因为材料中没有可验证的关联对象接口可以安全预取。本扩展不返回搜索列表、模型列表或 PDF 元数据。

## 上游工具与中间转换

上游来源在 `gateway.yaml` 中以 `adapter_only` 方式绑定：

- 传输：Streamable HTTP，`https://mcp.apify.com?tools=quickdraw/markitdown-mcp`
- 上游工具：`convert_to_markdown`
- 调用参数：`{ "uri": "<解码并校验后的文档 URI>" }`
- 超时：`180000` 毫秒，为较大的文档转换预留时间

适配器 `index.mjs` 只做以下必要工作：

1. 将业务地址中的 `document=<URI>` 解码为文档 URI，并限制为 `http/https`。
2. 通过 `ctx.mcp.call("convert_to_markdown", { uri }, { signal })` 只读调用上游，不调用其他工具。
3. 若调用抛出异常或 MCP 结果带 `isError`，转为带错误码的异常：
   - 含认证、令牌、`401/403` 等特征：`OBJECT_AUTH_REQUIRED`
   - 含未找到、无法抓取、`404` 等特征：`OBJECT_NOT_FOUND`
   - 其他转换失败：`OBJECT_READ_FAILED`
   - 地址格式或协议不合格：`OBJECT_INVALID_REF`
4. 从上游结果中提取 Markdown：
   - 优先使用 `structuredContent.markdown`，兼容 `text`、`content`、`result`、`output` 字符串字段。
   - 否则拼接 `content` 中的文本块。
   - 如果得到的是 JSON 文本信封，则解开并读取其中的 Markdown 字段或字符串数组。
   - 没有有效文本时抛出 `OBJECT_READ_FAILED`，不返回空壳对象。
5. 返回 `{ type: "document", data: { uri, markdown } }`。

没有其他上游工具调用，没有后台轮询、预取、缓存或写操作。

## 部署

将以下四个文件放入 ASG 扩展目录，并保持文件名不变：

- `asg-extension.json`
- `index.mjs`
- `gateway.yaml`
- `README.md`

配置环境变量后加载扩展；网关会按 `gateway.yaml` 中的 `search.sources.markitdown_convert_to_markdown` 建立唯一的私有 MCP 来源，并把它分配给 `extensions` 下的适配器 ID。`index.mjs` 不需要额外 npm 依赖，也没有构建步骤。

上游可能是被 Apify 聚合后暴露的普通 Actor 工具。若部署环境中的真实工具名或参数名不同，必须依据上游 `tools/list` 与 `inputSchema` 同步修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 的 `TOOL_NAME`、参数字段，不能保留不匹配的绑定。

## 凭据要求

Apify 托管 MCP 端点通常要求 Apify API 令牌。`gateway.yaml` 使用环境变量占位：

```yaml
Authorization: "env:APIFY_AUTHORIZATION"
```

部署时应设置：

```text
APIFY_AUTHORIZATION=Bearer <APIFY_TOKEN>
```

`env:APIFY_AUTHORIZATION` 必须提供完整的请求头值，包含 `Bearer ` 前缀。仓库和本文件不包含任何实际令牌。若目标环境支持直接填写原始令牌并自动添加 `Bearer`，应按平台实际约定改用对应变量，避免重复添加前缀。

即使文档 URI 本身是公开可访问的，只要 Apify 端点要求认证，缺少有效凭据时调用仍会失败并表现为 `OBJECT_AUTH_REQUIRED`。上游还必须能够从 Apify 运行环境访问该文档 URI；需要登录、位于内网或仅存在于调用者本地的文档不在本适配器支持范围内。

## 未实测情况

本次材料只提供服务注册信息、仓库地址、远端 URL 和对象类别列表，没有提供服务器的 `tools/list`、`inputSchema`、实际响应样例或可用凭据。因此以下事项未在本次交付中实测：

- 远端在带认证请求下实际暴露的工具名是否为 `convert_to_markdown`，以及参数名是否为 `uri`。实现按 MarkItDown MCP 的常见文档化契约编写，但这仍是部署前必须用真实 `tools/list` 核对的假设。
- Apify 是否会把该 Actor 以聚合工具形式重新命名，以及是否要求额外的 Actor 运行参数。
- 真实结果中的 Markdown 位于 `content` 文本块、`structuredContent` 还是 JSON 信封。代码已兼容这些常见形态，但未用真实响应验证。
- `Authorization` 环境变量在具体 ASG 网关版本中的替换细节。
- `example.com` 文档在当前 Apify 运行节点上能否成功抓取和转换。它是公开可访问且稳定的示例资源，但本次没有实际发起上游调用。

部署验收时应至少执行一次真实读取：使用示例引用或任意公开 PDF/HTML 文档，确认返回的 `data.markdown` 非空，并核对错误码是否符合预期。
