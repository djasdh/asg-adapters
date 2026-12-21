# Geekflare 网页抓取适配器

- 适配器 ID：`geekflare-75496b4d`
- 上游：Geekflare MCP，项目 `geekflare/geekflare-api-mcp`，托管地址 `https://mcp.geekflare.com/mcp`。
- 部署方式：本适配器通过 npm 包 `@geekflare/mcp@0.7.1`，使用 `npx -y @geekflare/mcp@0.7.1` 以 stdio 方式启动，并调用上游 `webScrape` 工具。
- 凭据要求：需要 Geekflare API Key。网关环境变量 `GEEKFLAIRE_API_KEY` 会映射为上游进程的 `API_KEY`。未配置有效密钥时无法读取页面。上游也支持浏览器登录或带 API Key 的托管地址，但本适配器未配置这些方式。
- 对象：仅声明 `page`，代表一次网页抓取的返回内容。引用格式为 `geekflare-75496b4d@page=<encodeURIComponent(url)>`。
- 示例：`geekflare-75496b4d@page=https%3A%2F%2Fexample.com`，解析后抓取 `https://example.com`。
- 读取行为：调用 `webScrape`，传入规范化后的 URL 与 `format: ['markdown']`；优先使用 `structuredContent`，否则合并上游返回的文本内容。仅允许不带用户名和密码的 `http` 或 `https` URL。
- 未实现说明：所给材料未包含 `screenshot`、`search` 等工具所接收的输入 Schema 与返回 Schema，因此未声明相应对象或搜索能力。
- 实测情况：未进行实际联网调用验证，因为材料中没有可用凭据；部署前需确认 API Key 有效、额度可用以及上游版本 `0.7.1` 可安装。
