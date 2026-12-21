# apinoa-90839992

本适配器把上游 `apinoa` MCP 的商品、TikTok 帖子、Google 搜索结果和 ChatGPT 回答映射为 ASG 对象，并提供 Google 网页搜索。

## 上游与地址

- 上游项目：`apinoahq/apinoa-mcp`，固定版本 `0.2.41`。
- 远端 MCP 地址：`https://api.apinoa.com/mcp`。
- 默认数据网关：`https://gateway.apinoa.com`。
- 部署方式：`gateway.yaml` 通过 `npx -y apinoa-mcp@0.2.41` 启动 stdio MCP，使用 `execute` 工具和代码模式。代码模式依赖包自行安装的 Deno 以及 Node.js 20 或更高版本。

## 凭据要求

所有数据调用都需要 apinoa API Key，可从 apinoa 控制台的 API keys 页面创建。请在网关环境中设置 `APINOA_API_KEY`，配置中只使用 `env:APINOA_API_KEY` 占位符，不包含实际密钥。

未配置有效密钥时，对象解析可能返回 `OBJECT_AUTH_REQUIRED`，搜索会返回 `kind: "auth"` 的错误结果。上游远端 MCP 支持无密钥 OAuth 登录，但本适配器使用 `npx` 和 API Key，不实现交互式 OAuth。没有无需凭据即可读取的数据示例。

## 对象与引用

- `product`：`apinoa-90839992@product=amazon:<查询词>:<序号>`，读取 Amazon 商品搜索结果中的对应记录。
- `post`：`apinoa-90839992@post=tiktok:<用户名>:<序号>`，读取该用户近期 TikTok 帖子列表中的对应记录。
- `search-result`：`apinoa-90839992@search-result=google:<查询词>:<序号>`，读取 Google 网页搜索结果中的对应记录。
- `answer`：`apinoa-90839992@answer=chatgpt:<提示词>`，读取 ChatGPT 对该提示词的回答。

查询词和提示词使用 URL 编码。每个引用都包含冷启动读取所需的全部信息，不依赖先前的搜索、会话或工具列表。这些引用按结果序号定位而不是按上游永久 ID 定位；上游排序变化后，同一引用可能指向不同记录。

## 搜索

搜索入口 ID 为 `gateway.search:apinoa-90839992`，调用 `apinoa.google.search` 并返回单行文本结果，每项带可再次解析的 `search-result` 引用。搜索结果数量受 `recallLimit` 控制，最多返回 20 条。

## 实现假设与未实测情况

当前环境没有配置 apinoa API Key，因此未进行真实联网测试。实现只调用上游只读操作，不调用写操作。

调用链假定 `execute` 接收 `{ code }` 并执行 `apinoa.<platform>.<operation>(params)`；返回内容兼容纯文本 JSON、`structuredContent` 和常见 `result` 包装。`apinoa.tiktok.posts` 与 Google 的 `search` 操作在材料中有直接依据；`apinoa.amazon.products` 与 `apinoa.chatgpt.answer` 的参数和返回字段根据上游文档描述推断，实际响应字段以上游为准。若上游调整工具参数或响应结构，可能需要调整实现。
