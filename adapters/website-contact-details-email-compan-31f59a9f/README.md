# website-contact-details-email-compan-31f59a9f

网站联系方式、邮箱与企业档案适配器。平台为 Apify 托管的 Streamable HTTP MCP 服务 `io.github.Shoomaii/contact-info-dossier`，适配器身份与平台身份分开；本适配器只提供一个上游原生工具 `extract_website_contacts_and_dossier`，不额外暴露搜索能力。

## 业务输入

调用 `resolve(address, options, ctx)`，地址格式如下：

- `company=<domain>`：读取该域名的整份联系人档案。示例：`company=salesforce.com`。
- `email=<domain>/<index>`：读取该域名档案中 `emails` 数组的零基下标记录。示例：`email=salesforce.com/0`。
- `contact=<domain>/phone/<index>`：读取该域名档案中 `phones` 数组的零基下标记录。示例：`contact=salesforce.com/phone/0`。

`<domain>` 可带 `http://`、`https://`、`www.`、路径或查询串，适配器会规范化并校验为域名。对象地址中的 `<index>` 必须是十进制非负整数。

## 业务输出

- `company`：返回 `{ type: "company", data, links }`。`data` 是上游返回的档案记录，并保证含规范化后的 `domain`；其他上游字段原样保留，例如邮箱、电话、社交资料、MX/SPF/DMARC、技术栈、联系/定价/招聘链接等（以实际上游返回为准）。`links` 为每个发现的邮箱和电话提供 `email_<n>`、`phone_<n>` 引用，不预取这些对象。
- `email`：返回 `{ type: "email", data, links }`。`data` 含 `domain`、`index`、`address`（可取得时）及上游邮箱条目的其他字段；`links.company` 指向所属档案。
- `contact`：返回 `{ type: "contact", data, links }`。`data` 含 `domain`、`index`、`phone`（可取得时）及上游电话条目的其他字段；`links.company` 指向所属档案。

错误使用带 `code` 的异常：`OBJECT_INVALID_REF`（地址格式或域名非法）、`OBJECT_NOT_FOUND`（未返回该域名档案，或指定下标的邮箱/电话不存在）、`OBJECT_AUTH_REQUIRED`（上游提示认证或令牌问题）、`UPSTREAM_ERROR`（其他上游工具错误）、`OBJECT_PARSE_ERROR`（上游未返回可解析内容）。不把工具错误包装成业务对象。

## 上游工具与中间转换

- 绑定工具：`extract_website_contacts_and_dossier`。
- 调用方式：仅通过 `ctx.mcp.call('extract_website_contacts_and_dossier', { domains: [domain] })` 只读调用；每次 `resolve` 只传入一个域名，不预取关联对象，不拼装未提供的工具。
- 响应解析：优先读取 `structuredContent`，否则读取首个文本内容并尝试按 JSON 解析；支持顶层数组、`items` 数组、`results` 数组，以及不直接含档案字段时的 `data` 包装。若记录带 `domain`、`website` 或 `url`，会校验其与请求域名一致。
- 字段转换：上游输入/输出没有在给定材料中提供完整 JSON Schema。输入参数按文档“按域名提取”的语义使用 `domains: [domain]`；邮箱列表兼容 `emails`、`emailAddresses`、`email_addresses`、`contactEmails`、`contact_emails`，电话列表兼容 `phones`、`phoneNumbers`、`phone_numbers`、`contactPhones`、`contact_phones`，并兼容字符串数组或对象数组。对象条目分别尝试读取 `email`/`address`/`value` 与 `phone`/`number`/`value`。这些兼容逻辑属于必要的响应归一化，未改变上游数据，也不伪造缺失字段。
- `contact` 只表示电话记录；社交资料、邮箱列表等保留在 `company` 的 `data` 中，不另造对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按 ASG 扩展包约定部署。
2. 网关会按 `gateway.yaml` 的 `search.sources.contact_info_dossier_extract` 创建私有 MCP 绑定，并以 `extensions.website-contact-details-email-compan-31f59a9f.mcp_sources` 授权给本适配器。
3. 传输为远端 Streamable HTTP：`https://shoomaii--contact-info-dossier.apify.actor/mcp`，超时设为 120000 毫秒。无需 npm 包或本地进程。
4. 本包未声明搜索入口，`provides` 为空数组。

## 凭据要求

- 上游强制要求 `Authorization: Bearer <APIFY_TOKEN>`，令牌来自 Apify Console 的 Settings → API & Integrations。
- 在网关运行环境中设置 `APIFY_AUTHORIZATION`，值必须包含 `Bearer ` 前缀，例如 `Bearer <你的 Apify 令牌>`；`gateway.yaml` 只写 `env:APIFY_AUTHORIZATION` 占位，不包含实际凭据。
- 无有效令牌时上游会拒绝请求。若网关在建立传输阶段即失败，错误可能由网关而非 `index.mjs` 返回。
- 上游按域名计费（文档标价每域名 0.002 美元，具体以 Apify 账单为准）。读取 `company`、`email`、`contact` 中的任意一个都会触发一次同域名的上游提取调用，因此分别读取会产生多次调用费用。

## 未实测情况

- 未使用真实 Apify 令牌执行端到端调用，因此 `company=salesforce.com`、`email=salesforce.com/0`、`contact=salesforce.com/phone/0` 是符合地址语法的参考示例；若该域名当前未被上游提取到邮箱或电话，对应下标读取会返回 `OBJECT_NOT_FOUND`，应以 `company` 对象返回的 `links` 为准。
- 给定材料只有工具名、功能说明和认证方式，没有上游工具的参数 Schema 或真实响应样例；输入参数名 `domains`、响应包装形式、字段别名和下标顺序均未经实测，若上游实际 Schema 不同，需要依据真实工具 Schema 调整 `index.mjs`。
- 未验证 `structuredContent`、文本 JSON、错误文本认证关键词分类在所有上游错误上的表现。
- 未验证网关对 `env:APIFY_AUTHORIZATION` 的注入细节和 120 秒超时是否足够覆盖最慢提取任务。
