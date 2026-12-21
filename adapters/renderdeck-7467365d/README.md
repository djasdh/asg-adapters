# RenderDeck 单源适配器

## 上游与地址

- 适配器 ID：`renderdeck-7467365d`
- 上游：RenderDeck 托管 MCP 服务
- MCP 地址：`https://renderdeck.dev/api/mcp`
- 源码仓库：`https://github.com/joelcmk/renderdeck-mcp`
- 传输方式：Streamable HTTP
- 实际绑定的原生工具：`list_themes`，这是文档中唯一的只读且免费工具。

## 对象与示例

- 主题目录：`renderdeck-7467365d@themes`
  - 返回 `type: "collection"`，`data.items` 中列出可独立寻址的主题引用。
- 单个主题：`renderdeck-7467365d@theme=<id>`
  - `renderdeck-7467365d@theme=obsidian`
  - `renderdeck-7467365d@theme=editorial`
  - `renderdeck-7467365d@theme=terminal`
  - `renderdeck-7467365d@theme=swiss`
  - `renderdeck-7467365d@theme=cobalt`

`image`、`pdf`、`slide` 对应的生成能力只由 `create_carousel`、`create_social_image`、`render_html_to_image` 提供。这些是写入或渲染操作，会消耗额度并生成新资产，且文档没有提供按 ID 读取已生成资产的工具。按照只读约束，本适配器不调用这些工具，也不把生成结果伪装成可冷启动读取的对象。

## 部署配置

`gateway.yaml` 将原生工具 `list_themes` 绑定为适配器专用 MCP 源 `renderdeck_7467365d_list_themes`，并挂载到扩展 `renderdeck-7467365d`。无需安装 npm 包，无需本地进程。

每个原生工具都单独绑定一个实例，本适配器只暴露以下只读调用：

```js
ctx.mcp.call('renderdeck_7467365d_list_themes', {})
```

主题解析通过一次 `list_themes` 调用完成；列表和单个主题都支持冷启动 fetch，不依赖之前的搜索、会话或工具列表。

## 凭据要求

RenderDeck 的托管 MCP 端点要求通过 `Authorization` 请求头携带 Dashboard 签发的 API Key。根据上游文档，`list_themes` 免费，但端点仍需鉴权；未提供有效凭据时可能无法读取，且本适配器没有无凭据的实际成功示例。

部署时设置环境变量：

- `RENDERDECK_AUTHORIZATION`

该变量的值必须是完整的请求头值，即 `Bearer ` 后接 RenderDeck Dashboard 生成的 API Key。不要把实际密钥写入仓库、YAML 或本文档。

`gateway.yaml` 中只使用占位符：

```yaml
Authorization: "env:RENDERDECK_AUTHORIZATION"
```

## 响应处理

- 优先读取 `structuredContent`，否则解析 MCP 文本内容中的 JSON，并兼容 JSON 代码围栏。
- 支持直接主题数组，以及 `themes`、`items` 数组；也兼容外层 `data`、`result` 包装和以主题 ID 为键的映射。
- 主题仅接受小写字母、数字、下划线、连字符组成的 ID，避免生成无法解析的引用。
- 上游错误、空响应、非法 JSON 或无法识别的主题结构都会抛出错误，不返回空壳数据。
- 不调用 `create_carousel`、`create_social_image`、`render_html_to_image`，不执行任何写操作。

## 未实测情况

本次交付没有可用的 RenderDeck API Key，因此未实际调用线上端点，也未实测 `list_themes` 的线上响应结构。实现按照公开工具说明和上述 JSON 响应形态做了容错归一化；如果线上返回格式发生变化，适配器会报 `OBJECT_INVALID_RESPONSE`，而不是猜测数据。未验证内容还包括：鉴权失败时网关抛出的具体错误码，以及线上主题列表是否新增了文档之外的主题。
