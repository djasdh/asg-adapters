# BORME 西班牙商业登记公报适配器（borme-c410d9eb）

## 上游与平台

- 平台：BORME API（西班牙商业登记公报 BORME，www.bormeapi.com）。
- 上游仓库：`bormeapi/borme-mcp`，修订 `bcdb6997be34a3ba4118600fa555336fe715e017`，服务器版本 2.2.0。
- 上游托管 MCP 地址：`https://mcp.bormeapi.com/mcp`，Streamable HTTP。
- 适配器身份：`borme-c410d9eb`，与平台身份分离。
- 本适配器只读，仅通过 `ctx.mcp.call` 访问上游，绑定的工具为 `search_events` 与 `get_company`，不调用任何写入操作。

## 提供的能力

- 对象 `company`：地址格式 `borme-c410d9eb@company=<NIF>`，例如 `borme-c410d9eb@company=A28015865`、`borme-c410d9eb@company=A15075062`。解析时以 NIF 调用上游 `get_company`，返回公司数据。
- 搜索入口 `gateway.search:borme-c410d9eb`：按公司名称片段调用上游 `search_events`（`company_name_contains`），从返回的 BORME 事件中提取公司，并以 `borme-c410d9eb@company=<NIF>` 作为结果引用。事件本身作为搜索摘要内嵌展示，不生成无法独立解析的事件引用。
- 事件、公告、商标或风险信号若未在本适配器中单独建模，可在上游返回的公司数据或搜索摘要中查看，不伪造独立地址。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段放入 ASG 扩展加载目录，并合并 `gateway.yaml` 的 `search.sources` 与 `extensions`。上游为远端 HTTP，无需 `npx`、无需本地进程或依赖。

## 凭据要求

- 默认配置不发送任何凭据，使用上游托管服务的免费计划；`X-API-Key` 未写入配置，因此可匿名读取，但受免费计划限额约束。
- 若部署账号需要在网关中携带 API 密钥，可自行在对应 source 的 `headers` 中加入 `X-API-Key: env:BORME_API_KEY`，并在环境中设置 `BORME_API_KEY`。本文件不包含任何实际凭据。
- 上游另有 OAuth 地址 `https://mcp.bormeapi.com/mcp/oauth`，需要 BORME API 账号且账号必须有有效 API 密钥；本适配器未采用该地址。
- 若上游返回 401/403/认证类错误，解析公司对象时会映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

- 本适配器未在真实 ASG 网关或真实上游上联调，未实际发起网络调用。
- `search_events` 与 `get_company` 的工具绑定、参数名及返回结构依据题给文档、Schema 与仓库证据编写；部署前建议在目标环境用上游 `tools/list` 核对工具名。若上游调整响应包装或字段名，搜索摘要提取可能降级，但不会伪造业务数据。
- 免费计划能否在具体部署网络环境中匿名访问，以及其限额和限流行为，未实测。
- 搜索只覆盖公司名称片段，不承诺完整历史分页；结果去重后数量可能少于 `recallLimit`。
