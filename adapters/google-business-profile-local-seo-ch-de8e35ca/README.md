# Google Business Profile 与本地 SEO 检查适配器

## 上游

- 注册名：`au.com.kangaroogrowth/gbp-local-seo`
- 显示名：Google Business Profile & Local SEO Checker
- 上游仓库：`https://github.com/itsbenraymond/gbp-local-seo-mcp`
- 上游版本：`1.0.2`
- 服务地址：`https://mcp.kangaroogrowth.com.au/mcp`
- 传输：Streamable HTTP，无会话、无状态
- 文档：`https://kangaroogrowth.com.au/free-tools/mcp`

上游提供只读的 Google Business Profile 与本地 SEO 检查工具。本适配器只绑定其中三个有明确输入 Schema 的原生工具，不调用写操作，也不提供搜索能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 适配器目录。
2. ASG 0.6.2 按 `asg-extension.json` 的 `entry` 加载 `index.mjs`。
3. `gateway.yaml` 注册三个 `adapter_only` MCP 源，全部指向同一个远端服务；无需安装 npm 包或本地依赖。
4. 网关运行环境需要能够通过 HTTPS 访问 `mcp.kangaroogrowth.com.au`。如果使用出口白名单，请放行该域名。

## 凭据要求

不需要任何凭据。上游是公开只读服务，无需登录、API Key 或访问令牌；`gateway.yaml` 因此没有配置授权头或 `env:` 密钥占位符。README 不包含任何实际凭据。

## 对象与引用

上游无状态，没有可枚举的数据库对象；本适配器把上游所需的输入编码到引用中，所以已知引用可以冷启动直接读取，不依赖之前的搜索、会话或工具列表。

所有引用中的参数都必须使用 `encodeURIComponent` 编码。`website` 必须包含 `http://` 或 `https://`。

| 对象类型 | 引用格式 | 上游调用 | 数据说明 |
|---|---|---|---|
| `profile` | `google-business-profile-local-seo-ch-de8e35ca@profile=website=<编码后的网站>` | `find_google_profile({ website })` | 读取商家网站并提取 Google Business Profile 链接及上游可识别的 Place ID/CID |
| `review` | `google-business-profile-local-seo-ch-de8e35ca@review=website=<编码后的网站>` | `read_site_reviews({ website })` | 读取网站公开的 schema.org 评分、评论数量和评论数据 |
| `post` | `google-business-profile-local-seo-ch-de8e35ca@post=text=<编码后的帖子文本>` | `check_gbp_post({ text })` | 对帖子草稿做只读预检 |

### 示例引用

```text
google-business-profile-local-seo-ch-de8e35ca@profile=website=https%3A%2F%2Fkangaroogrowth.com.au%2F
google-business-profile-local-seo-ch-de8e35ca@review=website=https%3A%2F%2Fkangaroogrowth.com.au%2F
google-business-profile-local-seo-ch-de8e35ca@post=text=Call%20us%20on%200400%20000%20000%20for%2020%25%20off!
```

- `profile` 和 `review` 示例使用上游运营方公开网站，读取结果是该网站当前公开内容。
- `post` 示例使用上游 README 中给出的原始调用文本。
- `find_google_profile` 可能因网站没有列出资料链接而得到空结果；`read_site_reviews` 也可能因网站没有评论标记而得到空结果。这些是上游针对当前网站返回的真实读取结果，适配器只负责原样返回。
- 长帖子会使 `post` 引用较长；引用不依赖本地存储，也不会被上游保存。

## 响应与错误处理

适配器优先读取 MCP 响应中的 `structuredContent`；如果没有，则解析文本内容中的 JSON。响应必须是 JSON 对象，否则抛出错误。上游返回 `isError` 时抛出 `UPSTREAM_ERROR`；引用格式、URL 编码或网站协议无效时抛出 `OBJECT_INVALID_REF`。返回数据是上游实时结构化结果，字段以上游响应为准。

## 未实测情况

本次生成只依据任务提供的 README、`src/index.js` 节选、`package.json` 和工具 Schema，没有在生成环境中向远端发起真实请求，也没有在 ASG 0.6.2 实机上执行集成测试。因此以下事项需要在部署后验证：

- 网关的 MCP Streamable HTTP 客户端能否正常连接该远端；
- 上游对三个工具的实际返回结构是否均为 JSON 对象；
- 示例网站在实时请求时是否确实包含资料链接或评论标记；
- 上游服务可用性和响应时间是否满足 `timeout_ms` 配置。
