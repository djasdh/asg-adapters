# ai-business-research-tenders-policie-55d978c8

## 上游与用途

本适配器对接模型上下文协议注册表中的 `io.github.adminglobalcostdata/ai-business-research-tenders-policie-55d978c8`，实际调用 **Apify MCP** 远程服务：

- 地址：`https://mcp.apify.com`
- 工具：`phonic_lily/tender-bid-qualifier`、`phonic_lily/policy-change-explainer`、`phonic_lily/datasheet-to-specs`、`phonic_lily/job-posting-tech-signals`、`phonic_lily/podcast-youtube-sponsor-finder`
- 上游仓库：`https://github.com/adminglobalcostdata/open-data-apis`
- 文档站点：`https://adminglobalcostdata.github.io/`

这些工具用于从单个外部资料地址提取结构化研究结果。本适配器只读调用上述工具，不调用写操作，不生成上游未提供的链接关系，也不提供搜索能力。

## 对象与地址

每个对象地址由适配器 ID、对象类型和经过 URL 编码的来源地址组成：

```text
ai-business-research-tenders-policie-55d978c8@<type>=<encoded-url>
```

支持的类型：

| 类型 | 上游工具 | 来源地址含义 |
| --- | --- | --- |
| `tender` | `phonic_lily/tender-bid-qualifier` | 招标页面或文件 |
| `policy` | `phonic_lily/policy-change-explainer` | 政策页面或文件 |
| `datasheet` | `phonic_lily/datasheet-to-specs` | 数据手册或 PDF |
| `job` | `phonic_lily/job-posting-tech-signals` | 招聘页面或文件 |
| `podcast` | `phonic_lily/podcast-youtube-sponsor-finder` | YouTube 播客页面或频道 |

来源地址必须是 `http` 或 `https` 地址，并应使用 `encodeURIComponent` 编码后放入地址。例如：

```text
ai-business-research-tenders-policie-55d978c8@policy=https%3A%2F%2Feur-lex.europa.eu%2Flegal-content%2FEN%2FTXT%2F%3Furi%3DCELEX%3A32024R1689
```

清单中的示例仅用于展示真实可用的地址格式；具体页面能否被上游处理，取决于页面类型、访问限制和上游工具行为。

## 调用链

1. 解析 `@` 后的 `type=encoded-url`。
2. 验证类型并解码来源 URL，仅接受 `http`、`https`。
3. 通过 `ctx.mcp.call` 调用对应的 Apify MCP 工具，参数为 `{ url }`。
4. 优先读取 `structuredContent`；没有时解析第一个文本内容块中的 JSON 对象。
5. 返回 `{ type, data }`，其中 `data` 是上游 JSON 对象原样内容。

上游响应若不是 JSON 对象、工具返回 `isError`、或地址无效，则抛出错误。错误码包括 `OBJECT_INVALID_REF` 和 `OBJECT_UPSTREAM_ERROR`。

## 凭据要求

Apify MCP 要求 Apify API Token。部署时设置环境变量 `APIFY_TOKEN`，网关通过以下请求头传递：

```yaml
Authorization: "env:APIFY_TOKEN"
```

未设置有效 Token、Token 无权限、配额不足或上游拒绝请求时无法读取。本文档和仓库不包含任何实际凭据。上游执行可能产生 Apify 费用，额度与计费以 Apify 账户为准。

## 部署

`gateway.yaml` 为每个上游原生工具分别绑定了独立的 `mcp` 来源，全部标记为 `adapter_only: true`，并统一列入扩展的 `mcp_sources`。传输方式为远程 `http`，单次调用超时设置为 120000 毫秒。

部署环境需要能够访问 `https://mcp.apify.com`，并提供 `APIFY_TOKEN`。扩展清单不提供搜索提供者，因为所给材料没有证明存在可用的关键词搜索工具或公开检索接口。

## 未实测与已知限制

- 未使用真实 `APIFY_TOKEN` 调用上游，所有工具的实际输入 Schema 和输出 Schema 均未在给定材料中提供。
- 当前实现按单文档工具场景向每个工具传递 `{ url }` 参数；这是待验证的适配假设。如果上游实际要求 `startUrl`、数组、附加语言参数或其他字段，需要按真实 Schema 调整，不能视为已验证可用。
- 输出仅校验为 JSON 对象，未假设或重命名任何上游业务字段，因此不会虚构标题、摘要、评分、招标编号或关联链接。
- 上游返回非对象 JSON、纯文本或结构化错误时，本适配器会报错，不会把错误文本包装成业务对象。
- 清单示例指向公开页面，但未实际验证这些页面均能被对应工具成功处理。
- 上游工具可能限流、需要付费额度、拒绝某些域名或无法读取登录后内容；这些条件取决于 Apify 与上游 Actor。
- 未实现分页或搜索，因为材料中没有可查证的分页协议或搜索接口。
- 需要登录或授权的资料来源同样受上述限制：即使地址可公开访问，Apify 凭据也仍然是必要条件。
