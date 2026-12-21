# google-maps-to-b2b-agency-pitch-work-8bf21d6e

本适配器把上游 MCP 的网站合规审计工具封装为单一业务对象 `lead`。适配器身份是 `google-maps-to-b2b-agency-pitch-work-8bf21d6e`，上游平台是托管在 Apify 的 MCP 服务 `com.bahatechsoftware.omni/google-maps-b2b-compliance-lead-workflow`，两者互不混同。

## 业务输入

- 对象引用：`google-maps-to-b2b-agency-pitch-work-8bf21d6e@lead=<domain>`。
- `<domain>` 是业务网站域名，例如 `omni.bahatechsoftware.com`。`resolve` 也会接受带 `http://`、`https://`、`www.`、路径、查询串或端口的写法，并归一化为小写主机名；若归一化后不是合法主机名，会抛出 `OBJECT_INVALID_REF`。
- 调用者只需提供这个域名，不需要预先获取任何上游内部 ID、分集编号或会话状态。已知域名可直接冷启动读取。
- 不提供 `search` 能力：上游 MCP 只暴露一个必须传入 `website` 的审计工具，没有可按关键词列出候选的接口，因此不构造搜索或候选集合。

## 业务输出

`resolve` 返回 `{ type: 'lead', data }`，其中 `data` 是上游审计结果对象，字段如下：

- `businessName`、`website`、`domain`、`phone`：业务名称、归一化网站、归一化域名、电话。
- `emails`：企业邮箱字符串数组。
- `gdprConsentV2`、`hasDmarc`、`hasHsts`：布尔合规标志。
- `wcagMissingAltCount`：缺少 alt 的图片数。
- `issueCount`：问题总数。
- `agencyOpportunityScore`：0–100 的商机评分。
- `pitchHook`：个性化外联话术。

响应必须是包含上述字段且类型正确的 JSON 对象，并且 `domain` 必须与请求域名一致，否则抛出 `OBJECT_INVALID_RESPONSE` 或 `OBJECT_NOT_FOUND`。本对象没有可解析的关联对象，因此不返回 `links`。

## 上游工具与中间转换

- 上游工具：`generate_b2b_compliance_pitch_lead`，来自上游 `tools/list` 证据；入参 Schema 为对象，`website` 必填，`businessName` 可选。
- 适配器只通过 `ctx.mcp.call('generate_b2b_compliance_pitch_lead', { website: 'https://<domain>' })` 调用，不传 `businessName`，不调用其他工具，不枚举工具列表。
- 中间转换：
  1. 解析 `lead=<domain>` 并归一化域名，校验主机名标签。
  2. 把域名拼成 `https://<domain>` 作为上游必填的 `website`。
  3. 读取上游 MCP 返回：优先使用 `structuredContent`（若为对象），否则取 `content` 中 `type` 为 `text` 的文本块并解析 JSON。
  4. 校验字段类型与请求域名一致性，通过后返回 `lead` 对象。
- 错误处理：上游 `isError` 为真时提取文本，若包含认证、禁用、支付或余额相关提示则抛出 `OBJECT_AUTH_REQUIRED`，否则抛出 `OBJECT_UPSTREAM_ERROR`；返回内容无法解析或字段不符时抛出 `OBJECT_INVALID_RESPONSE`。

## 部署

1. 将 `index.mjs` 与 `asg-extension.json` 作为扩展包部署，入口为 `index.mjs`，扩展 ID 为 `google-maps-to-b2b-agency-pitch-work-8bf21d6e`。
2. 将 `gateway.yaml` 片段合并到网关配置：`search.sources.gmaps_b2b_pitch_lead` 绑定上游 MCP 工具，`extensions.google-maps-to-b2b-agency-pitch-work-8bf21d6e.mcp_sources` 引用该源。
3. 上游传输为远端 Streamable HTTP，地址 `https://bahatech--google-maps-b2b-compliance-lead-workflow.apify.actor/mcp`，超时设为 90 秒，以覆盖上游对目标网站抓取、DNS 查询及计费事件上报的时间。
4. 不需要额外 npm 包、Python 依赖或本地构建步骤；适配器运行环境只需支持 ESM 和 `ctx.mcp.call`。

## 凭据要求与计费

- 配置中未写入任何实际凭据，也未添加认证请求头。上游文档未说明该 MCP 端点需要固定 API Key 请求头。
- 上游 `mcpize.yaml` 与 README 标注该工具按事件计费，并存在 x402/USDC 付费通道；Apify 托管端点在生产中是否需要访问令牌、付费订阅或网关鉴权，需由部署方与上游确认。若部署环境需要鉴权，应由网关注入对应配置，而不是写在源码中。
- 若上游因鉴权、支付或额度原因拒绝请求，适配器会以 `OBJECT_AUTH_REQUIRED` 报错，不会伪造数据。

## 未实测情况

- 本次仅依据仓库源码、Schema 和服务器声明实现，未在真实网络中调用托管 MCP 端点，因此未验证远端当前可用性、实际响应耗时、x402 计费交互和鉴权行为。
- 示例 `google-maps-to-b2b-agency-pitch-work-8bf21d6e@lead=omni.bahatechsoftware.com` 取自上游 README 的默认审计目标，未实测其当前返回值。
- 未实测上游对特殊域名、重定向、超时或 DNS 查询失败时的具体错误文本；此类情况统一按上游错误或无效响应处理。
