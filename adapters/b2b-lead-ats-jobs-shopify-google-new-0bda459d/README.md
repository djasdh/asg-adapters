# B2B 新闻、Shopify 商店与邮箱线索适配器

## 上游

- 适配器 ID：`b2b-lead-ats-jobs-shopify-google-new-0bda459d`
- 上游项目：`shashwat282002/b2b-data-mcp-tools`
- 上游命名空间：`io.github.shashwat282002/b2b-data-mcp-tools`，版本 `1.0.0`
- 上游形态：Apify 托管 MCP，Streamable HTTP
- 地址：`https://mcp.apify.com/?tools=fetch-actor-details,shashwatbindal/b2b-website-contact-email-verifier,shashwatbindal/unified-ats-jobs-hiring-leads,shashwatbindal/google-news-rss-markdown-feed,shashwatbindal/shopify-store-catalog-intelligence,shashwatbindal/app-store-play-store-reviews`

本适配器只使用其中三个 Actor 工具：

| 适配器对象 | 上游 Actor | 网关绑定工具名 |
| --- | --- | --- |
| `news` | `shashwatbindal/google-news-rss-markdown-feed` | `shashwatbindal--google-news-rss-markdown-feed` |
| `store` | `shashwatbindal/shopify-store-catalog-intelligence` | `shashwatbindal--shopify-store-catalog-intelligence` |
| `email` | `shashwatbindal/b2b-website-contact-email-verifier` | `shashwatbindal--b2b-website-contact-email-verifier` |

ATS 招聘线索、App Store/Play 评论与 Actor 详情工具不在本次对象范围内，因此没有声明。

## 凭据要求

- 上游要求 `Authorization: Bearer <APIFY_API_TOKEN>`，没有可用的匿名读取方式。
- `gateway.yaml` 仅使用 `env:APIFY_API_TOKEN` 占位，仓库中不包含实际令牌。
- 未设置该环境变量或令牌无效时，上游通常返回 401/403；适配器会将这类失败标记为 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

所有地址都以适配器 ID 加 `@` 开头。地址由 `index.mjs` 解析，调用方不需要了解上游工具名、域名补全方式或响应提取方式。

### 新闻 `news`

- 地址：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@news=<URL 编码的查询词>`
- 示例：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@news=artificial%20intelligence`
- 一个地址代表一个关键词新闻流。条目内嵌在 `data.items`，不单独生成引用；`data.text` 保留上游可能返回的 Markdown/纯文本，`data.raw` 是原始响应。
- 该对象同时作为搜索入口：引擎按查询词调用同一个新闻工具，返回一条引用，正文取前三条新闻的标题、来源、时间和摘要，压成单行。查询无结果时返回空数组。

### Shopify 商店 `store`

- 地址：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@store=<商店域名或网址>`
- 示例：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@store=allbirds.com`
- 实现会把输入规范化为小写主机名，并补成 `https://<主机名>`；带有路径的输入只保留主机名。网址中的用户名和密码会被拒绝。
- 返回 `data.domain`、`data.storeUrl`、`data.products` 与 `data.raw`。

### 邮箱 `email`

- 地址：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@email=<网站域名或网址>`
- 示例：`b2b-lead-ats-jobs-shopify-google-new-0bda459d@email=stripe.com`
- 同样规范化为小写主机名并补成 `https://<主机名>`。
- 返回 `data.domain`、`data.websiteUrl`、`data.contacts` 与 `data.raw`。`verified`、`mx` 保留上游字段原值，不在本地推断验证结果。

## 搜索

- 引擎 ID：`gateway.search:b2b-lead-ats-jobs-shopify-google-new-0bda459d`
- 清单已声明 `provides: ["search"]` 和对应的 `search_engines`。
- 搜索要求非空查询词，最多 200 个字符；空白会被折叠。
- 返回的引用一定可以再次调用 `resolve`：引用中携带规范化查询词的 URL 编码。
- 搜索失败时返回 `{ok:false, error:{kind:"api", message}}`，不会把工具错误包装成新闻对象。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入 ASG 扩展目录。
2. 把 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置，并保持三个键名唯一。
3. 为网关进程设置 `APIFY_API_TOKEN`。该变量只应由部署环境注入。
4. 确认网关能够访问 `https://mcp.apify.com`。三个工具共用同一个远端 MCP 地址，分别按工具名绑定；每个工具独立超时 120 秒，以覆盖 Apify Actor 启动与运行时间。
5. 重新加载网关后，先调用新闻引擎确认搜索，再分别用 `store`、`email` 示例检查对象读取。

## 未实测与已知假设

- 本次交付没有可用的 Apify 令牌，也没有可匿名读取的公开示例，因此**没有对远端做真实请求验证**。三个示例只保证地址格式可解析，不保证对应 Actor 当前一定返回非空业务数据。
- 材料只给出了 MCP 地址、Actor 标识和仓库节选，**没有给出各 Actor 的输入 JSON Schema、原始响应示例或动态工具名的实际 `tools/list` 结果**。实现中的调用参数使用了与 Actor 业务含义一致的 `query`、`storeUrl`、`websiteUrl`；响应解析采用对 `items`、`products`、`contacts`、`emails` 等常见数组字段的兼容提取。如果上游实际字段名不同，需要按官方 Actor Schema 调整 `TOOLS` 调用参数或 `*_KEYS` 常量。
- 网关中的工具名按 Apify 动态工具将 Actor 标识中的 `/` 替换为 `--` 的约定书写，例如 `shashwatbindal--google-news-rss-markdown-feed`。这一点同样未经本次实测确认；若实际 `tools/list` 返回不同名称，只需修改 `gateway.yaml` 中的 `tool`，无需改动对象地址。
- 未实现 ATS 职位、应用商店评论、Actor 详情等未声明为对象的能力；未调用任何写操作或 Actor 运行控制工具。
- 上游结果为空时对象仍返回真实空列表与 `raw`，不会伪造商品、邮箱或新闻条目；上游工具报错、鉴权失败或响应无法解析时直接抛错。
