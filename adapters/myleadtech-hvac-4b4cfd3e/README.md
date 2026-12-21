# MyLeadTech HVAC ASG 适配器

适配器 ID：`myleadtech-hvac-4b4cfd3e`。平台身份与适配器身份分开：上游是 MyLeadTech HVAC MCP 服务，本适配器只负责把 `answer`、`model` 两类业务对象映射为上游只读工具调用。

## 上游与地址

- 上游仓库：`MyLeadTech/myleadtech-mcp`，版本 `0.1.0`，材料中的 revision 为 `9f4370c5c2182358bfd48e54f743764158354199`。
- 使用托管服务，地址：`https://mcp.myleadtech.app/mcp/`，传输方式为 Streamable HTTP。
- 仓库中的本地 stdio 实现已标记冻结且未发布到 PyPI，因此部署不使用 `npx`，而是通过网关的 HTTP MCP 源访问托管端点。
- 上游文档说明其响应遵循 `ar-00/1` 契约，并带有 `contract_version` 与 `MLT-Contract` 头；本适配器不依赖该头，只解析 MCP 结果中的 `structuredContent` 或内容文本里的 JSON。

## 对象与工具

| 对象 | 上游工具 | 说明 |
| --- | --- | --- |
| `answer` | `answer_hvac_question` | 针对一个 HVAC 问题生成回答，返回摘要、页面级依据、下一步操作建议与安全提示。 |
| `model` | `resolve_equipment` | 按铭牌型号或系列查询覆盖情况与候选设备，不要求先调用搜索或其他工具。 |

### `model`

格式：

```text
myleadtech-hvac-4b4cfd3e@model=<URL 编码的型号或系列>[?brand=<品牌>&market=<市场>&language=<语言>]
```

示例：

```text
myleadtech-hvac-4b4cfd3e@model=926TC
myleadtech-hvac-4b4cfd3e@model=24ACC636A003?brand=Carrier
```

`model` 地址中的型号值会作为 `reference` 传给 `resolve_equipment`；`brand`、`market`、`language` 原样作为同名参数。型号中的空格、连字符或斜杠应进行 URL 编码。上游返回的 `covered`、`family_only`、`ambiguous`、`cited_only`、`not_covered` 都作为对象数据返回，不把它们改造成工具错误。

### `answer`

格式：

```text
myleadtech-hvac-4b4cfd3e@answer=<URL 编码的问题>[?brand=<品牌>&model_reference=<型号或系列>&fault_code=<故障码>&language=<语言>&audience=<technician|homeowner>&limit=<正整数>]
```

示例：

```text
myleadtech-hvac-4b4cfd3e@answer=How%20often%20should%20an%20HVAC%20air%20filter%20be%20replaced%3F
myleadtech-hvac-4b4cfd3e@answer=What%20does%20fault%20code%20E4%20mean%3F?brand=Carrier&audience=technician
```

地址中的问题字段就是 `answer_hvac_question` 的 `question` 参数；其余查询参数按名称原样传给上游。`audience` 只接受 `technician` 或 `homeowner`，`limit` 只接受正整数。上游返回的 `ok`、`abstained`、`needs_clarification`、`empty` 等状态都作为答案数据返回。

素材中没有提供可单独按 ID 读取既有答案的上游工具，因此 `answer` 引用以问题和可选参数作为冷启动地址；相同的引用可以独立解析，不依赖之前的搜索或会话。

## 搜索能力

提供 `gateway.search:myleadtech-hvac-4b4cfd3e`。当前只声明了可独立寻址的 `answer` 与 `model` 对象；搜索实现直接调用 `answer_hvac_question`，从回答的 `summary` 字段生成一行结果，并返回指向完整答案的 `answer` 引用。

该搜索每次执行都会触发一次 `answer_hvac_question` 调用，可能消耗计费单元；上游对 `ok` 回答按 1 unit 计费，其他状态是否计费以服务端返回为准。搜索只返回一个答案候选，不会伪造多个文档行。要解析返回的 `answer` 引用，网关会再次调用上游生成完整回答。

未把 `search_hvac_documents` 或 `get_hvac_source` 暴露为对象，是因为现有材料没有给出可核验的 `source_id` 格式和搜索结果字段结构，无法提供不会伪造 ID 的 `source` 引用。

## 部署与凭据

`gateway.yaml` 为每个原生工具分别绑定了一个 MCP 源实例，均为 `adapter_only`，统一使用：

```yaml
transport:
  type: http
  url: "https://mcp.myleadtech.app/mcp/"
  headers:
    Authorization: "env:MYLEADTECH_AUTHORIZATION"
```

部署前必须设置环境变量 `MYLEADTECH_AUTHORIZATION`，其值应为完整的 `Bearer <MyLeadTech API Key>`。API Key 从 MyLeadTech 控制台获取；仓库不包含、也不应写入任何实际凭据。不要设置为裸 Key，因为当前网关占位符只负责替换整个环境变量值。

`answer_hvac_question` 的超时为 60 秒，`resolve_equipment` 的超时为 30 秒。网关把扩展 `myleadtech-hvac-4b4cfd3e` 绑定到这两个源。

## 公开访问与计费限制

- 上游托管端点要求 `Authorization: Bearer ...`，素材没有提供无需凭据即可成功读取的公开动态数据或公开示例，因此本适配器没有匿名可用的读取示例。所有对象解析都需要有效的 MyLeadTech 凭据。
- `resolve_equipment` 不计费；`answer_hvac_question` 在 `status` 为 `ok` 时按文档计 1 unit，`abstained`、`needs_clarification`、`empty` 不计费。搜索能力会触发该工具，因此每次搜索都可能计费。
- 上游文档给出每分钟 30 次 answers 的频率限制；被限流时上游会返回 `rate_limited`。适配器不自动重试，以免重复计费。
- 适配器只调用 `answer_hvac_question` 和 `resolve_equipment` 两个读取/生成工具，不调用写工具，不持久化任何上游数据。

## 未实测说明

本次交付没有可用的 MyLeadTech API Key，也没有实际向 `https://mcp.myleadtech.app/mcp/` 发起请求。因此：

- 示例 `model=926TC` 来自上游 README 中列出的型号示例；示例 `answer=...` 是合法的编码格式，未验证该具体问题在服务端返回 `ok` 还是抽回回答。
- 对响应结构的处理依据已知文档中的 `structuredContent`、文本 JSON、`summary`、`notice` 等契约字段；深层答案字段不作猜测，答案对象整体返回。
- 认证失败、工具错误、空响应、非 JSON 文本与空对象会抛出错误；文本含认证类错误时映射为 `OBJECT_AUTH_REQUIRED`。未验证托管端点在各种错误下实际返回的文本格式。
- 上游受版本与契约演进影响；若实际返回字段或鉴权方式与上述材料不一致，需要以真实凭据联调结果为准。
