# CivicPolicyDesk 税务抵免与福利适配器

- 适配器 ID：`io-github-yl124915300-dot-civic-poli-99fd0746`
- 上游仓库：`yl124915300-dot/global-smb-tax-credits-2027`
- 上游 MCP 地址：`https://a2a.civicpolicydesk.xyz/mcp`
- 协议：MCP Streamable HTTP
- 版本依据：上游注册信息版本 `1.0.1`，仓库修订号 `ecb0bd2a12ac4bbfbda321490a5b7f3ecf507e4d`

## 提供的对象

### `alert=<slug>`

表示各国 2026–2027 年税务抵免或福利截止日期的 RFC 5545 `.ics` 日历提醒。适配器调用上游 `get_benefit_stacking_combos(country)`，从真实返回内容中提取包含 `<slug>.ics` 的日历链接，并保留命中记录在 `details` 中。

可用地址示例：

- `io-github-yl124915300-dot-civic-poli-99fd0746@alert=us-irs-dec31`
- `io-github-yl124915300-dot-civic-poli-99fd0746@alert=jp-furusato-dec31-jan10`
- `io-github-yl124915300-dot-civic-poli-99fd0746@alert=de-kfw-dec31`
- `io-github-yl124915300-dot-civic-poli-99fd0746@alert=uk-backdating-window`
- `io-github-yl124915300-dot-civic-poli-99fd0746@alert=au-fy-check`

返回的 `calendar_url` 是上游给出的公开 `.ics` 链接；适配器本身不直接访问该链接。

### `form=<code>`

表示上游资格核对结果中可验证的官方表单或申报代码。适配器调用上游 `check_citizen_benefit_eligibility(country, household_context)`，只在上游返回 JSON 中确实出现对应代码时返回对象；找不到则抛出 `OBJECT_NOT_FOUND`。

可用地址示例：

- `io-github-yl124915300-dot-civic-poli-99fd0746@form=US-5695`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=US-8812`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=DE-458`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=UK-AA1A`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=UK-PC1`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=JP-1-10`
- `io-github-yl124915300-dot-civic-poli-99fd0746@form=AU-CCS`

## 搜索能力

未声明搜索能力。现有证据只显示上游可按国家进行资格核对，但没有验证过可跨国家、仅凭关键词独立搜索的工具接口，因此不提供 `provides: ["search"]`。

## 部署

将本目录中的 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 部署到 ASG 0.6.2 网关。`gateway.yaml` 为两个上游原生工具分别绑定一个 `adapter_only` MCP 实例：

- `civic_check_eligibility` → `check_citizen_benefit_eligibility`
- `civic_stack_combos` → `get_benefit_stacking_combos`

所有对象解析都通过 `ctx.mcp.call` 访问上游；每个 `resolve` 都可冷启动，不依赖之前的搜索、会话或工具列表。

## 凭据要求

依据现有注册信息，该远端 MCP 地址为公开、无凭据端点，配置中未设置认证请求头。若后续上游改为需要认证，应在部署环境中通过密钥占位配置请求头，不要把真实密钥写入仓库或适配器文件。

## 未实测与限制

- 本次未实际调用远端 MCP 端点，也未联网验证 `https://a2a.civicpolicydesk.xyz/mcp` 的当前可用性。
- 表单对象依赖上游资格核对结果中出现相应表单代码；如果上游调整返回结构或命中排序，可能返回 `OBJECT_NOT_FOUND`，适配器不会伪造表单记录。
- 提醒对象依赖 `get_benefit_stacking_combos` 返回真实 `.ics` 链接；当前实现以通用对象遍历方式提取链接，不假设未在材料中给出的完整字段结构。
- 上游是可变的第三方政策核对服务，不是政府机构；其内容不构成法律、税务或福利申请保证。
