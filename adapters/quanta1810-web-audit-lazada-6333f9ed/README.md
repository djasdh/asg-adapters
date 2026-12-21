# Quanta1810 网站公开联系邮箱适配器

## 上游

- 平台：Apify 托管的 Streamable HTTP MCP 服务。
- 上游仓库：`QuanTa1810/quanta1810-mcp`，`QuanTa1810 Web Audit & Lazada Tools`。
- 实际调用的端点：`https://mcp.apify.com/?tools=quanta1810/website-contact-finder`。
- 实际调用的原生工具：`quanta1810--website-contact-finder`。
- 本适配器只使用该工具，只读，不调用写操作。

## 实现对象

- `email`：某网站公开页面披露的联系邮箱。地址格式为
  `quanta1810-web-audit-lazada-6333f9ed@email=<website>~<address>`。
  - `<website>` 为网站域名，例如 `example.com`。
  - `<address>` 为该网站公开邮箱，例如 `info@example.com`。
- 解析 `email` 地址时，适配器会把域名传给上游工具，再在返回记录中按邮箱大小写不敏感地匹配。
- 返回字段包含 `email`、`website`，并尽量从上游记录中归一化 `page`、`contactPage`、`socialLinks`。
- 示例 `quanta1810-web-audit-lazada-6333f9ed@email=example.com~info@example.com` 仅说明地址格式，不保证 `example.com` 实际披露该邮箱。
- 上游未返回所请求邮箱时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`；凭据问题抛出 `OBJECT_AUTH_REQUIRED`。

## 凭据要求

- 该上游需要 Apify 账号的访问凭据，不支持匿名读取。
- `gateway.yaml` 通过环境变量占位符 `env:APIFY_TOKEN` 设置 `Authorization` 请求头。实际部署时，`APIFY_TOKEN` 的值应包含 `Bearer ` 前缀，例如 `Bearer <Apify API token>`。
- 也可以按 Apify 文档使用 OAuth 登录，但本网关片段采用 API token 方式。
- README 不包含任何实际凭据；请勿把 token 提交到版本库。

## 部署

1. 设置环境变量 `APIFY_TOKEN`，值为完整的 `Authorization` 头内容。
2. 将 `gateway.yaml` 片段合并到网关配置中，保留源名 `quanta1810_website_contact_finder` 与扩展 `quanta1810-web-audit-lazada-6333f9ed` 的映射。
3. 确保网关能访问 `https://mcp.apify.com`，并加载本目录的 `asg-extension.json` 与 `index.mjs`。
4. 可通过解析一个真实公开邮箱 ref 验证连通性；若需要调整字段名，应按上游真实响应修改归一化逻辑。

## 未实测说明

- 未使用真实 Apify 凭据对上游进行联网实测，也未验证 Apify 当前实时返回的字段命名。
- `website-contact-finder` 的输入参数按公开说明使用 `{ "websites": ["<域名>"] }`；返回解析兼容 MCP `structuredContent`、文本 JSON、常见数组包装以及常见邮箱字段命名。若上游实际 Schema 不同，需要根据真实响应调整。
- 未实现搜索能力，因为该工具是定点网站邮箱发现，证据未表明它支持任意查询检索。
