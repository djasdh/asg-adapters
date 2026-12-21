# VsNews 适配器（vsnews-7cfb214e）

## 上游

- 上游服务：VsNews，MCP 标识 `ai.vsnews/vsnews`，文档版本 `1.9.1`
- 仓库：https://github.com/VSNEWS/VSNEWS
- MCP 地址：`https://www.vsnews.ai/mcp`
- 传输方式：Streamable HTTP 远端 MCP
- 适配器 ID：`vsnews-7cfb214e`；VsNews 是上游名称，不是适配器身份

本适配器只读，不调用任何写操作，仅通过 `ctx.mcp.call` 访问上游的 `list_news`、`get_news`、`search_news` 三个工具。上游 README 另列有 `list_posts`，本适配器未实现该能力。

## 对象与地址

| 对象 | 地址示例 | 说明 |
| --- | --- | --- |
| `news` | `vsnews-7cfb214e@news=https://www.vsnews.ai/news/crypto/212047?lang=cn` | 单篇快讯。地址使用上游实际返回的文章 URL，不根据数字 ID 拼接详情地址。 |
| `collection` | `vsnews-7cfb214e@collection=category=ai&lang=cn` | 按频道和语言读取的最新快讯集合，条目为指向 `news` 的引用记录。 |

`collection` 支持的 `category` 为：`all`、`ai`、`crypto`、`us_equity`、`hk_equity`、`forex`、`commodity`、`tech`、`politics`、`bond`、`sports`；`lang` 为 `cn` 或 `en`。集合最多返回 50 条去重后的引用记录；上游未提供已查证的翻页字段，因此不生成 `links.next` 或 `links.prev`。

`news` 的 `data` 保留 `get_news` 返回的原始对象，并保证包含可用的 `url`；常见字段包括 `title`、`url`、`time`、`category`、`source`、`summary` 以及上游返回的正文内容字段。

## 搜索

搜索入口 ID 为 `gateway.search:vsnews-7cfb214e`，调用上游 `search_news`，参数为 `query`。结果只包含带有合法 VsNews 文章 URL 的条目，每条返回 `ref` 和单行文本；`options.recallLimit` 用于限制返回条数，默认 20，最大 50。

示例查询：`比特币 ETF`、`美股 美元 最新消息`、`人工智能 最新进展`。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 中的片段部署到 ASG 网关。网关按 `gateway.yaml` 为每个原生工具建立独立的 MCP 源实例，并通过 `extensions.vsnews-7cfb214e.mcp_sources` 绑定。无需安装 npm 包或运行本地子进程，网关需能访问 `https://www.vsnews.ai/mcp`。

## 凭据要求

根据 VsNews 官方 README，MCP 服务匿名、只读且不需要登录或 API Key，因此传输配置未添加认证头。材料中的 `access-token`、`api` 属于上游平台/接入概念，不是本适配器暴露的独立业务对象。若未来上游启用认证，需要在网关侧以 `env:NAME` 占位注入，不得写入真实凭据。

## 解析、错误与限制

- 优先读取 MCP 的 `structuredContent`；没有时解析文本内容中的 JSON。
- 上游工具返回 `isError` 时抛出 `OBJECT_UPSTREAM_ERROR`；无法解析响应时同样抛错。
- 非法地址抛出 `OBJECT_INVALID_REF`；单篇快讯不存在或缺少标题时抛出 `OBJECT_NOT_FOUND`。
- 仅接受 `https://www.vsnews.ai/news/<频道>/<数字ID>` 形式的文章地址，查询参数可保留。
- 遵守上游署名要求：复用内容时保留标题、来源和原文链接，并注明数据来自 VsNews。
- 上游建议 MCP 调用不超过每分钟 30 次，硬上限为每分钟 60 次（按 IP）。

## 未实测说明

本适配器在编写时未连接 `https://www.vsnews.ai/mcp` 进行实测。工具用途、频道值、语言值和字段名来自上游公开 README 与 Registry 元数据；`list_news` 使用 `category`、`lang`，`get_news` 使用文章 `url`，`search_news` 使用 `query`，这些参数名及响应外层包装形式尚未经真实调用确认。实现已兼容常见数组包装和单对象包装，但若上游实际 Schema 不同，需要按真实响应调整。
