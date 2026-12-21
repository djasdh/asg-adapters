# Substack 通讯归档、文章与 RSS 情报适配器

## 上游与地址

- 适配器 ID：`substack-newsletter-archive-posts-rs-6ec8084f`
- 上游仓库：`Mr-Wolf-Dev/substack-intel-mcp-server`，MCP Server 版本 `0.1.1`
- 上游名称：Substack Newsletter Archive, Posts & RSS Intel + MCP
- 远端 Standby MCP 地址：`https://mr-wolf-1--substack-intel-mcp-server.apify.actor/mcp`
- 传输方式：Streamable HTTP
- 绑定工具：`fetch_substack_posts`、`search_substack_archive`、`get_publication_stats`

## 凭据要求

远端 Apify Standby 拒绝无认证请求，必须提供 Apify API Token。网关配置通过环境变量 `APIFY_AUTHORIZATION` 注入完整请求头值，格式为：

```text
Bearer <你的 Apify API Token>
```

该值不是裸 Token，需包含 `Bearer ` 前缀。Token 可在 Apify 控制台的 Integrations 页面创建；运行和按事件计费会使用对应的 Apify 账户。不要将真实 Token 写入仓库或本文件。未配置有效凭据时，适配器会将上游认证错误映射为 `OBJECT_AUTH_REQUIRED`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并到网关配置；三个工具绑定键必须保持与 `index.mjs` 中的常量一致。
3. 在网关进程环境中设置 `APIFY_AUTHORIZATION`。
4. 确保运行环境可访问 `mr-wolf-1--substack-intel-mcp-server.apify.actor` 的 443 端口，并具备 `URL`、`decodeURIComponent`、`fetch` 所依赖的现代 Node.js 运行时。
5. 本适配器不安装上游 npm 包，不直接访问 Substack，仅通过 `ctx.mcp.call` 调用绑定的 MCP 工具。

## 对象与定位方式

所有地址均以 `substack-newsletter-archive-posts-rs-6ec8084f@` 开头。

| 对象 | 地址格式 | 实际示例 |
| --- | --- | --- |
| `newsletter` | `@newsletter=<出版物>` | `substack-newsletter-archive-posts-rs-6ec8084f@newsletter=newsletter.pragmaticengineer.com` |
| `post` | `@post=<出版物>/<文章标识>` | `substack-newsletter-archive-posts-rs-6ec8084f@post=newsletter.pragmaticengineer.com/226374821` |
| `metric` | `@metric=<出版物>` | `substack-newsletter-archive-posts-rs-6ec8084f@metric=newsletter.pragmaticengineer.com` |
| `rss-feed` | `@rss-feed=<出版物>` | `substack-newsletter-archive-posts-rs-6ec8084f@rss-feed=newsletter.pragmaticengineer.com` |

`<出版物>` 可填写 Substack 子域名、自定义域名、出版物 URL 或 slug，与上游 `fetch_substack_posts(publication, ...)` 的输入一致。文章标识优先使用上游返回的 `postId`，缺失时兼容 `url` 或 `slug`；地址中的出版物和文章标识均会做 URL 编码。

## 各对象的数据来源

- `newsletter`：调用 `fetch_substack_posts(publication, sort="new", audience="all", limit=50)`，返回样本数量、免费/付费/未知受众计数，以及样本内互动字段合计。点赞、评论、转推合计在没有任何数值时为 `null`。返回的 `links` 指向样本文章、`metric`，并在观察到 RSS 回退条目时指向 `rss-feed`。
- `post`：读取该出版物的最新最多 50 篇文章，按 `postId`、`url` 或 `slug` 匹配。因此只能定位上游最新归档窗口内的文章；更早的文章不能凭猜测的 ID 定位。文章记录保留上游字段，互动数字直接内联在 `data` 中。
- `metric`：直接调用 `get_publication_stats(publication, sampleSize=50)`，返回上游统计对象，并关联回 `newsletter`。
- `rss-feed`：读取最新最多 50 篇文章，仅保留 `sourceFeed === "rss_feed"` 的条目。只有上游归档接口失败并实际触发 RSS 回退时该类记录才存在；若本次返回没有 RSS 回退记录，会报 `OBJECT_NOT_FOUND`，不会伪造 RSS 内容。`feedUrl` 仅在能从出版物或文章 URL 推导出 HTTP(S) 源站时填写，否则为 `null`。

`search_substack_archive` 已单独绑定但未声明为通用搜索提供者：该工具要求调用方先给出一个或多个出版物，不能作为仅凭关键词的公开搜索使用。适配器未提供 `search` 能力。

## 只读与错误处理

适配器只调用读取型工具，不调用任何写操作。错误码包括：

- `OBJECT_INVALID_REF`：地址前缀、类型、分隔符或编码无效。
- `OBJECT_NOT_FOUND`：最新归档窗口内没有匹配文章，或本次未观察到 RSS 回退条目。
- `OBJECT_AUTH_REQUIRED`：上游要求 Apify 授权或凭据无效。
- `OBJECT_UPSTREAM_ERROR`：其他上游调用失败。
- `OBJECT_UPSTREAM_INVALID`：上游响应无法解析或缺少必要字段。

## 未实测说明

以上内容根据任务提供的上游 README、仓库清单、`src/main.ts` 片段与 MCP Server 清单整理。编写环境未提供 Apify API Token，也没有对远端 Standby 端点执行在线调用，因此实际认证头、上游 MCP 结果的包装形态、字段空值和统计对象结构均未实测。代码对常见的文章数组包装 `items`、`posts`、`results`、`data` 做了兼容，并在记录缺少 `postId`、`url`、`slug` 或响应不是预期 JSON 时显式报错，而不是用空数据冒充结果。若上游实际返回结构与文档不同，需要根据真实响应调整解析逻辑。
