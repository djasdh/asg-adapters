# Webcrawl Anything 适配器

本适配器对接上游 MCP 服务 **Webcrawl Anything**（`io.github.brainfish-ai/webcrawl`，包 `@webcrawl/mcp` 版本 `1.5.2`）。上游仓库为 `brainfish-ai/webcrawl`，托管地址为 `https://webcrawl.app/mcp`。

## 提供的能力

- **网页搜索**：搜索入口为 `gateway.search:webcrawl-anything-d166c75c`，底层调用 `web_search`。结果中的 `ref` 均指向本适配器的 `page` 对象，可直接冷启动读取。
- **站点地图集合 `map`**：底层调用 `web_map`，返回发现到的网页引用记录。地址格式为 `webcrawl-anything-d166c75c@map=<encodeURIComponent(URL)>`，例如 `webcrawl-anything-d166c75c@map=https%3A%2F%2Fexample.com`。
- **网页 `page`**：底层调用 `web_read`，按 URL 直接读取单个公开网页。地址格式为 `webcrawl-anything-d166c75c@page=<encodeURIComponent(URL)>`，例如 `webcrawl-anything-d166c75c@page=https%3A%2F%2Fexample.com%2F`。

`map` 与 `page` 都只需要引用本身即可读取，不依赖先前的搜索、工具列表或会话。搜索和地图条目中的 `page` 引用使用规范化后的 HTTP(S) URL 编码生成，因此可由 `resolve` 直接解析。

未单独暴露 `access-token` 和 `api`：前者是凭据而非可独立寻址的业务数据，后者是上游接入元数据，均不适合作为用户读取的对象。上游的写操作、监控创建操作也未接入；本适配器只调用只读工具 `web_search`、`web_map`、`web_read`。

## 部署与运行

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录，由网关加载。
2. `gateway.yaml` 为每个上游工具单独绑定一个 MCP 源实例，统一以 `npx -y @webcrawl/mcp@1.5.2` 启动 stdio 服务，并设置 `WEBCRAWL_MODE=local`、`WEBCRAWL_MCP_SCHEMA_PROFILE=compact`。
3. 运行环境建议 Node 24 LTS；上游文档说明 Node 22.20 及以上也可运行。
4. 首次启动时 `npx` 需要能够访问 npm 注册表并安装固定版本包。

## 凭据要求

本地模式不需要 API Key，也不需要账号。`gateway.yaml` 固定设置 `WEBCRAWL_MODE=local`，不会读取或使用任何实际密钥；上游的 `WEBCRAWL_API_KEY`（托管云模式）未配置，也不应写入本仓库。若改用托管服务，需要另行配置凭据，但本适配器不依赖该模式。

## 未实测与解析说明

本适配器未在真实 Webcrawl Anything 服务上联网实测，也未在目标网关中做过端到端验证。可见材料只给出了工具名称与功能说明，没有提供 `web_search`、`web_map`、`web_read` 的完整输入输出 Schema。因此实现按文档语义使用 `query`、`limit`（搜索，仅在有召回上限时传入）和 `url` 参数，并处理以下返回形态：

- 优先使用 MCP 的 `structuredContent`；
- 没有结构化内容时尝试解析 JSON 文本；
- 对搜索结果兼容常见数组字段（如 `results`、`items`、`web`、`pages`）以及带 `url`/`link`/`href` 的条目，同时支持从 Markdown 链接或纯文本 URL 中提取实际网页地址；
- 对地图结果兼容 `urls`、`links`、`items`、`results`、`pages` 等数组以及纯文本 URL；
- `web_read` 返回结构化对象时原样保留并补充 `url`，返回纯文本时包装为 `{ url, markdown }`。

遇到工具错误、空内容或无法从响应中解析出有效网页地址时会抛错或返回搜索失败，不会伪造 URL 或空壳对象。如真实上游的参数名或字段名与上述约定不同，只需调整 `index.mjs` 中的源常量、调用参数及归一化函数。
