# hamir-e755d09c

hamir 新闻目录的单源 ASG 适配器。

## 上游

- 上游项目：`hamir-app/mcp`，提交 `e944ae1f2180ed53d17fab35c5285dbb335b8208`。
- 远端 MCP：`https://hamir.app/mcp`，Streamable HTTP。
- 官网：`https://hamir.app`。
- 仅使用只读工具 `search` 和 `fetch`；未绑定 `save_articles` 写操作。

## 提供的对象与搜索

- `article`：通过 `hamir-e755d09c@article=<id>` 独立寻址。`<id>` 使用上游 `search` 返回的文章 ID，`resolve` 直接调用 `fetch`，不依赖先前的搜索、会话或工具列表。
- 搜索入口：`gateway.search:hamir-e755d09c`。它调用上游 `search`，将结果转换为单行文本和可解析的 `article` 引用；上游未提供结果时返回空数组。
- `rss-feed`、`news` 未声明：节选未给出可按 ID 或 URL 冷启动读取单个来源或单条新闻聚合的入参约定，避免生成无法解析的引用。

## 部署

将 `gateway.yaml` 合并到网关配置。`search` 和 `fetch` 各自绑定一个 `mcp_sources` 实例，均指向同一个远端地址，且 `adapter_only: true`。无需本机启动命令或 npm 包。

## 凭据与网络

- 上游文档说明无需登录，`gateway.yaml` 未配置请求头或密钥。
- 运行环境需能通过 HTTPS 访问 `https://hamir.app/mcp`。
- 未使用任何环境变量，也未包含任何实际凭据。

## 未实测与限制

- 本次未连接远端进行实测；响应结构按 MCP 的 `structuredContent` 或 JSON 文本响应兼容处理。
- 上游仓库节选未列出工具输入 Schema；`search` 的 `query` 参数和 `fetch` 的 `id` 参数依据 README 中“matching a query”“an id for `fetch`”的说明实现，若上游实际字段不同需调整。
- 摘要仅在来源允许 AI 摘要时由上游返回；正文不返回。
- 结果数量受上游单次调用上限约束；节选未给出分页参数，因此未暴露翻页链接。
- 示例中的文章 ID 仅表示地址格式；实际可用引用应由搜索结果或上游已知的文章 ID 产生。
- 上游 `search` 或 `fetch` 返回工具错误时，搜索返回 `ok: false`，读取按 `OBJECT_NOT_FOUND` 或通用上游错误抛出。
