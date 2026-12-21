# NestDaddy 适配器（nestdaddy-6c7abf97）

## 上游与地址

- 上游：NestDaddy MCP 服务，Streamable HTTP，远端地址 `https://mcp.nestdaddy.com/mcp`。
- 上游文档说明其提供实时新闻、全文页面读取、研究论文等能力；本适配器只使用只读工具 `read_page`。
- 适配器对象：`article`、`news`、`paper`，均以目标页面的 http(s) URL 作为可冷启动定位的地址，地址中的 URL 需整体编码后放入 ref。
- 示例：
  - `nestdaddy-6c7abf97@article=https%3A%2F%2Fnestdaddy.com%2Fapis`
  - `nestdaddy-6c7abf97@news=https%3A%2F%2Fnestdaddy.com%2Fblog%2Fadd-live-web-search-to-claude-mcp`
  - `nestdaddy-6c7abf97@paper=https%3A%2F%2Farxiv.org%2Fabs%2F1706.03762`

## 部署

1. 部署 `asg-extension.json`、`index.mjs` 与 `gateway.yaml`。
2. 在网关进程环境中设置 `NESTDADDY_API_KEY`，值为从 `https://nestdaddy.com/mcp` 获取的 NestDaddy API Key。`gateway.yaml` 只通过 `env:NESTDADDY_API_KEY` 引用环境变量，文件内不含实际密钥。
3. 网关按 `extensions.nestdaddy-6c7abf97.mcp_sources` 启动远端 MCP 连接，`Authorization: Bearer <NESTDADDY_API_KEY>` 由网关注入。

## 凭据与读取条件

- 读取全部需要 NestDaddy API Key；无匿名或免凭据读取方式。缺少或无效凭据时，上游通常返回未授权/禁止错误，适配器会将其映射为 `OBJECT_AUTH_REQUIRED`。
- 不调用任何写操作；仅通过 `ctx.mcp.call` 调用绑定的只读 `read_page` 工具。

## 实现范围与未实测说明

- 依据材料中的工具说明（`read_page`：读取文章或页面的完整文本）及 REST 文档中 `/api/v1/extract?url=` 的 URL 参数对应关系，实现使用 `{ url }` 调用 `read_page`；对象数据优先取 `structuredContent`，否则解析文本内容或 JSON，文本无内容时报错。
- 作者环境没有实际 NestDaddy API Key，未对上游进行在线实测；`read_page` 的实际返回结构以运行时为准。
- 材料未提供搜索类工具的输入参数和输出 Schema，因此未实现搜索入口（`provides` 为空），也未猜测参数或结果字段；`news`、`paper` 同样通过已验证的页面读取能力按 URL 定位，不依赖先搜索。
- 未提供账号凭据时无法验证真实页面内容；示例 URL 为真实可达页面地址，不包含伪造的对象 ID。
