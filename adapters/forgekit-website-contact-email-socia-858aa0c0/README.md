# ForgeKit 网站联系方式提取适配器

## 上游

- 适配器 ID：`forgekit-website-contact-email-socia-858aa0c0`
- 上游服务：ForgeKit Website Contact, Email & Social Scraper MCP
- MCP 地址：`https://forgekit--website-contact-email-phone-extractor.apify.actor/mcp`
- 上游传输：Streamable HTTP / JSON-RPC
- 来源修订：`8a3e74719874c8920dffbdc8ff8e7a44320b632e`
- 本适配器只绑定并调用只读工具 `extract_website_contacts`，不调用批量工具，不调用任何写操作。

## 对象与地址

仅提供一个业务对象 `contact`：某个域名的网站联系方式提取报告。

- 引用格式：`forgekit-website-contact-email-socia-858aa0c0@contact=<domain>`
- 示例：`forgekit-website-contact-email-socia-858aa0c0@contact=example.com`
- `domain` 为域名，例如 `example.com`；允许子域名和大小写，适配器会转为小写并去掉末尾的点。不要传协议、路径或端口。
- 该对象可直接冷启动读取，不依赖之前的搜索、工具列表、会话或对话。
- 邮箱、电话、社交资料等属于报告内的数据，上游没有提供按邮箱或社交资料单独查询的工具，因此不拆分为独立对象或不可解析的引用。
- 上游材料未给出可用的搜索查询能力，因此不提供 `search_engines`。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 一起部署。`gateway.yaml` 已绑定唯一源 `fk_website_contacts_extract` 到上游工具 `extract_website_contacts`，并在扩展 `forgekit-website-contact-email-socia-858aa0c0` 下启用该源。

## 凭据要求

上游要求 Apify API Token。`gateway.yaml` 只使用环境变量占位符 `env:APIFY_AUTHORIZATION`，仓库不包含任何实际凭据。

部署时请将环境变量 `APIFY_AUTHORIZATION` 设置为完整的 Authorization 头值，即：

```text
Bearer <你的 Apify API Token>
```

不要只设置裸 Token，也不要提交真实 Token。根据上游 README，该服务按事件计费（网站联系方式提取为每 1K 域名 2 美元），免费 Apify 账户的月度赠送额度不等同于免凭据访问。

## 未实测与核对项

- 当前没有可用的 Apify 凭据，因此未对上游执行真实调用，也未验证示例域名的实际返回值。
- 提供的材料只列出了工具名和计费说明，没有给出 `extract_website_contacts` 的完整入参、出参 Schema。本实现按单域名工具语义向该工具传入 `{ domain }`，并读取 MCP 的 `structuredContent`；若不存在，则解析文本内容中的 JSON 对象。这些调用与解析细节是部署前需要优先用真实凭据核对的部分。
- 若实际上游要求不同的入参名（例如 URL 字段）或返回不同的包装结构，需要据实调整 `invoke` 与 `decodeResult`；当前不对未知字段做猜测性转换。
- 错误处理中，上游错误文本匹配 `401`、`403`、未授权、禁止访问、认证或 API Token 等关键词时映射为 `OBJECT_AUTH_REQUIRED`，其他工具错误或传输错误映射为 `OBJECT_UPSTREAM_ERROR`。未将普通工具错误伪装成业务对象，也未凭猜测映射 `OBJECT_NOT_FOUND`。
- 请求超时由网关的 `timeout_ms: 120000` 控制；上游网页抓取耗时可能较长，可按实际部署情况调整。
