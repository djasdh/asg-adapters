# Innerfetch 适配器

适配器 ID：`innerfetch-91825907`

## 上游

- 服务：Innerfetch（`io.github.innerfetch/innerfetch`）
- 地址：`https://api.innerfetch.com/mcp`
- 传输：无状态 Streamable HTTP
- 认证：请求头 `X-API-Key`，也支持 `Authorization: Bearer`，本适配器使用 `X-API-Key`
- 说明文档：<https://innerfetch.com/agents>
- API 文档：<https://api.innerfetch.com/docs/>
- 仓库：`https://github.com/innerfetch/innerfetch-mcp`

本适配器只读，使用四个上游工具：`company_details`、`company_search`、`work_email_lookup`、`profile_lookup`。不调用批量、状态、额度或其他工具。

## 对象与地址

- 公司：`innerfetch-91825907@company=<domain>`
  - 示例：`innerfetch-91825907@company=stripe.com`
  - 实现会先规范化域名，再调用 `company_details`。
- 工作邮箱：`innerfetch-91825907@email=<local-part>@<domain>`
  - 示例：`innerfetch-91825907@email=jane.doe@example.com`
  - 邮箱示例仅展示地址格式，不代表该邮箱一定存在公开记录。
  - 实现会先规范化域名并将本地部分转为小写，再调用 `work_email_lookup`。
- 人物资料：`innerfetch-91825907@profile=<http-or-https-url>`
  - 示例：`innerfetch-91825907@profile=https://www.linkedin.com/in/williamhgates`
  - 仅接受公开 HTTP/HTTPS 页面地址，调用 `profile_lookup`。

已知引用可直接解析，不依赖之前的搜索、工具列表或会话。上游返回空结果、`found: false`、`exists: false` 或未找到错误时抛出 `OBJECT_NOT_FOUND`；认证失败时抛出 `OBJECT_AUTH_REQUIRED`；地址格式错误时抛出 `OBJECT_INVALID_REF`。不会把工具错误或空壳数据当作对象返回。

## 搜索

入口导出搜索运行时 `gateway.search:innerfetch-91825907`，底层调用 `company_search`，查询参数为自然语言描述。搜索结果会转换为 `innerfetch-91825907@company=<domain>` 引用，并对结果去重、去掉多行文本，最多返回请求的 `recallLimit` 条（上限 50，默认 10）。没有结果时返回成功的空结果数组；上游失败时返回 `{ ok: false, error: { kind: "api", message } }`。

未发现可确认的上游分页参数，因此没有暴露额外分页能力。

## 部署

1. 在网关环境中设置 `INNERFETCH_API_KEY`，值从 `https://app.innerfetch.com` 获取。配置文件只使用 `env:INNERFETCH_API_KEY` 占位，不包含实际密钥。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到现有网关配置，保留各来源键名的唯一性。
3. 重启或重载网关后，即可通过搜索入口或直接引用访问对象。

需要登录和 API Key；没有可用于无凭据读取的公开示例。若未设置 `INNERFETCH_API_KEY`，上游调用会因认证失败而不可用。

## 未实测情况

本适配器未使用真实 Innerfetch 凭据进行在线联调，也未请求真实企业、邮箱或人物数据。工具名和能力来自提供的 README；实现按 `domain`、`query`、`email`、`url` 这四个最小业务参数调用上游，并按上游文档使用 `X-API-Key`。响应解析兼容 `structuredContent` 和 JSON 文本内容，但实际返回字段、错误文本、搜索响应结构及参数约束仍需在配置密钥后以线上响应和 `https://api.innerfetch.com/docs/` 为准。若上游修改工具参数或响应格式，可能需要相应调整适配器。
