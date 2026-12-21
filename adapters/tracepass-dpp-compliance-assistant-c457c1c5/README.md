# TracePass 欧盟数字产品护照合规助手适配器

## 上游与地址

- 上游：`eu.tracepass/compliance`（TracePass DPP Compliance Assistant），服务版本 `1.32.0`。
- 仓库：`malinoto/tracepass-mcp-server`，证据修订 `98bf624e73885f1b93c57c32fcc7cf90d37bc375`。
- 远端地址：`https://ai.tracepass.eu/compliance/mcp`，Streamable HTTP，仅接受 POST。
- 适配器身份：`tracepass-dpp-compliance-assistant-c457c1c5`，与平台名分离。

## 对象与读取方式

- `law=<category>`：调用 `tracepass_templates` 的 `get` 动作，读取指定产品类别的合规规则模板。示例类别为 `battery`。
- `answer=<category>;<factKey>=<factValue>[;...]`：调用 `tracepass_scope` 的 `check` 动作，按类别和事实条件获取范围或义务判定。事实键值按字符串传递，可用百分号编码；示例来自上游文档中的电池判定条件。
- 仅使用只读动作；未实现搜索，因为材料没有给出可验证的通用搜索工具。
- 未实现 `product` 和 `event`：节选没有提供可确认的读取参数和响应结构，避免猜测上游接口。

## 部署

将 `gateway.yaml` 合入网关配置即可，不需要本地 npm 进程，也不使用 npx。两个上游原生工具分别绑定为独立实例，均由适配器直接调用。

## 凭据要求

所有读取都需要 TracePass 凭据，没有可无凭据访问的公开示例。网关通过 HTTP 头 `Authorization` 传递，值来自环境变量：

```yaml
Authorization: "env:TRACEPASS_AUTHORIZATION"
```

部署时设置 `TRACEPASS_AUTHORIZATION`，其内容为完整的 `Bearer` 头值：使用带 `tp_` 前缀的 API key，或使用具备相应权限的 OAuth 2.0 访问令牌。OAuth 的浏览器授权流程不在本适配器内完成，需要由外部取得令牌后注入环境变量。项目不包含任何实际凭据。

## 未实测情况

- 没有可用凭据，因此未对线上端点执行真实调用或端到端验证。
- 上游返回结构按 MCP 的 `structuredContent` 或 JSON 文本解析；若上游返回包装层或非 JSON 文本，对象内容可能保留包装层，或按无效响应报错。
- 认证错误和未找到错误的分类基于上游错误文本的启发式匹配，真实错误措辞未实测。
- `law=battery` 与 `answer=battery;battery.use=traction;battery.vehicleCategory=L` 来自材料示例，但未在线上确认其当前可用性。
