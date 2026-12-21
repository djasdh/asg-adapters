# b2b-website-lead-contact-tech-stack-e75289e2

NovaLabs 的 B2B 公司域名富集 MCP 的 ASG 单源适配器。对外只暴露两个只读业务对象：`company`（公司档案）和 `email`（公司富集结果中的单个邮箱联系人）。不提供搜索能力，因为节选没有给出任何搜索或列表型上游工具。

## 业务输入

| 对象 | 引用格式 | 输入说明 |
| --- | --- | --- |
| `company` | `b2b-website-lead-contact-tech-stack-e75289e2@company=<domain>` | `<domain>` 是公司域名，可带 `http(s)://`、路径、端口或 `www.`，适配器会规范化。示例：`...@company=linear.app`。 |
| `email` | `b2b-website-lead-contact-tech-stack-e75289e2@email=<domain>/<primary\|email>` | `<domain>` 是用于富集的公司域名；`primary` 选择上游 `contactSummary.primaryOutboundEmail`（或同义字段），也可写完整邮箱地址精确定位。示例：`...@email=linear.app/primary`。 |

`email` 地址中的邮箱部分会做 URL 解码和大小写规范化；`primary` 不会退化为“取第一个邮箱”，找不到主邮箱时返回 `OBJECT_NOT_FOUND`。

## 业务输出

### `company`

`data` 保留上游富集结果的字段，并补充规范化后的 `domain` 和 `companyName`。节选可确认的字段包括：

- `domain`、`companyName`、`description`
- `leadQualityScore`、`leadTier`
- `techStack`、`socialProfiles`
- `contactSummary`、`emailInfrastructure`、`hiringAndAts`

若上游声明了主外发邮箱，返回顶层链接：

```json
{
  "primaryEmail": {
    "ref": "b2b-website-lead-contact-tech-stack-e75289e2@email=linear.app/primary",
    "text": "主外发邮箱地址"
  }
}
```

### `email`

`data` 包含 `email`、`companyDomain`，以及上游给出的 `role`、`category`、`primary`、`source` 等元数据（存在时保留）。返回公司链接：

```json
{
  "company": {
    "ref": "b2b-website-lead-contact-tech-stack-e75289e2@company=linear.app",
    "text": "公司名称"
  }
}
```

错误约定：未知或非法地址抛 `OBJECT_INVALID_REF`；上游未返回指定邮箱抛 `OBJECT_NOT_FOUND`；上游鉴权失败抛 `OBJECT_AUTH_REQUIRED`；其余上游错误抛 `OBJECT_READ_FAILED`。

## 上游工具与中间转换

| 项目 | 内容 |
| --- | --- |
| 上游 MCP | `https://novalabs.bot.cd/mcp/b2b-leads`，Streamable HTTP |
| 网关绑定工具 | `enrich_company_domain`，参数 `{ "domain": "<规范化域名>" }` |
| 调用方式 | 仅通过 `ctx.mcp.call` 只读调用；每次 `resolve` 独立冷启动，不依赖搜索、会话、工具列表或历史状态。 |
| 响应解析 | 优先读取 `structuredContent`；否则解析 `content[]` 中的 JSON 文本；兼容 `{ "result": {...} }` 包装。 |
| 邮箱收集 | 扫描上游结果中名称含 `email` 或 `contact` 的字段（排除 `emailInfrastructure`、`contactSummary` 等聚合字段），再补充 `contactSummary.emails/contacts` 与主外发邮箱。 |
| 主邮箱定位 | 依次检查 `contactSummary.primaryOutboundEmail`、`contactSummary.primaryEmail`、`primaryOutboundEmail`、`primaryEmail`。 |
| 链接 | `company.links.primaryEmail` 与 `email.links.company` 均为可直接冷启动解析的引用；不预取关联对象。 |

邮箱列表的字段名节选未完整展示，因此适配器按字段名模式收集；如果远端实际字段名不在上述模式内，可在 `extractEmails` 中补充，不影响 `company` 的原始结果保留。

## 部署

1. 将本目录四个文件放入 ASG 扩展包目录。
2. 将 `gateway.yaml` 片段合并到网关配置；`extensions` 键必须保持为 `b2b-website-lead-contact-tech-stack-e75289e2`。
3. 网关通过 `b2b_lead_enrich_company_domain` 这一个 `adapter_only` 源调用远端 MCP，超时 30 秒。
4. 无 npm 依赖，入口为 `index.mjs`，运行时需要支持 `fetch`/ESM 的 Node 环境。

## 凭据要求

上游 README 声明该托管 MCP 为零鉴权 Streamable HTTP，不需要 API Key 或登录。`gateway.yaml` 未配置任何 `Authorization` 或环境变量；不要在本包中写入实际凭据。若远端后续改为鉴权，网关侧应使用 `headers: { Authorization: "env:NAME" }` 形式注入。

## 未实测与已知边界

- 节选没有包含远端 MCP 的 `tools/list` 或工具 Schema。网关绑定的工具名 `enrich_company_domain` 和入参 `{domain}` 是依据仓库导出函数 `enrichCompanyDomain(domain, options)` 推断的，尚未实测；部署前应以远端实际工具清单为准，若名称或参数不同，需同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 的 `TOOL`。
- 未实际请求 `https://novalabs.bot.cd/mcp/b2b-leads`，远端可用性、超时、零鉴权状态和返回字段均未验证。
- 示例域名 `linear.app` 来自上游 README/测试脚本；示例 `email=linear.app/primary` 依赖该域名的富集结果确实包含主外发邮箱，未实测。
- 上游失败时如果返回 `ok:false` 或非 JSON 文本，会按 `OBJECT_READ_FAILED` 抛错，不会把错误文本当作业务对象返回。
- 不提供搜索、批量富集、导出、跨公司筛选或分析；这些组合由 Agent 在 Python 中完成。
