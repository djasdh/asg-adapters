# china-tax-knowledge-base-284154bc

中国财税知识库 MCP 的 ASG 单源适配器。平台身份由 `adapterId` 表达，上游身份是远程 Streamable HTTP 服务 `https://mcpapi.caixiaoyun.com.cn/mcp`。

本包只暴露业务原子能力：一次候选搜索、一次文档读取、一次条款读取、一次当前账号套餐额度读取。不把上游工具逐个照搬成能力，也不把校验、关系图谱、版本比较、反馈提交等工具包装成业务对象。

## 文件

- `asg-extension.json`：V2 manifest，声明对象 `document`、`law`、`price` 与一个搜索入口。
- `index.mjs`：单文件 ESM，导出 `resolve` 与 `engine`，无第三方依赖。
- `gateway.yaml`：网关片段，为实际用到的每个上游原生工具单独绑定一个私有 MCP 源。

## 业务输入与输出

### 1. `document` 文档

- 地址：`china-tax-knowledge-base-284154bc@document=<identifier>`
- 输入：`identifier` 为 1–160 字的上游可识别标识，可以是文档标识、精确文号或题名；地址可含 URL 编码。
- 调用链：`china-tax-knowledge-base-284154bc` 的 `resolve` 直接调用网关私有源 `china_tax_get_source`，对应上游 `get_source({identifier})`，无需先经搜索取得内部 ID。
- 输出：`{type:'document', data}`，`data` 为上游 `structuredContent.result.payload` 原样对象，通常包含 `canonical_document_id`、`primary_document_number`、`official_sources`、`evidence`、正文与截断标记等。
- 返回字段以真实上游为准；本适配器不伪造正文，不把工具错误或空对象当作文档。
- 示例：`china-tax-knowledge-base-284154bc@document=5237365`（来自上游文档中的《中华人民共和国增值税法》自检样例）。

### 2. `law` 条款

- 地址：`china-tax-knowledge-base-284154bc@law=<identifier>/<locator>`
- 输入：`identifier` 为 1–160 字的文档标识、文号或题名；`locator` 为 1–80 字的实际条号或定位符，例如 `第二十三条`。以最后一个 `/` 分隔两段。
- 中间转换：上游 `get_clause` 要求 `source_id`，而调用者只知道文档标识。适配器先调用 `get_source({identifier})`，读取真实响应中的 `canonical_document_id`，再校验其为 1–80 字字符串，最后调用 `get_clause({source_id: canonical_document_id, locator})`。调用者不需要先读内部 ID。
- 输出：`{type:'law', data:{document, clause}, links:{document}}`。`data.document` 只保留 `canonical_document_id`、`title`/`document_title`、`primary_document_number`、`version_id` 等概要字段；`data.clause` 为 `get_clause` 的 `payload` 原样对象，含 `clause_text`、`ordinal`、坐标或 `passage_ref`、`clause_context` 等。
- 关联：`links.document.ref` 指向同一 `document` 对象，可在需要时由 Agent 另取全文，不预取。
- 示例：`china-tax-knowledge-base-284154bc@law=5237365/第二十三条`（依据上游文档反复出现的《增值税法》第二十三条示例拼装）。

### 3. `price` 当前账号套餐与额度

- 地址：`china-tax-knowledge-base-284154bc@price=account`（仅支持 `account`）
- 上游工具：`get_account_status`，无入参。
- 输出：`{type:'price', data}`，`data` 为上游返回的当前账号套餐、到期日、今日剩余额度等字段。
- 边界：该对象仅反映登录账号的状态；公开价目表、套餐介绍并未通过上游工具提供，不虚构为可读对象。
- 需要凭据；未登录、凭据失效或无权限时抛出带 `OBJECT_AUTH_REQUIRED` 的错误。

## 搜索能力

- 搜索引擎身份：`engine.id = gateway.search:china-tax-knowledge-base-284154bc`，`engine.group = gateway.search`，`engine.name = china-tax-knowledge-base-284154bc`，与 manifest 的 `search_engines[0].id` 一致。
- 业务输入：`query`（1–500 字）；`options.recallLimit` 转为上游 `top_k`，范围 1–8，默认 5；`options.signal` 在调用前检查取消。
- 上游工具：`search_evidence({query, top_k})`。
- 输出：`{ok:true, latencyMs, results:[{ref, text}]}`，每条 `ref` 是指向 `document` 的完整引用，`text` 为单行标题、文号及上游可得的摘要或证据坐标；不预取正文，不返回条款或价目对象。
- 失败：`{ok:false, latencyMs, error:{kind:'api', message}}`，例如未授权、额度限制、参数不合法或网络错误。
- 搜索阶段只发送 `query` 与 `top_k`，不发送 `as_of`、`tax_type`、`region`、`content_type`；如需按业务日复核，可由 Agent 读取对象后结合正文、条款上下文或另外决定是否查询，适配器不在候选阶段假定业务日。

## 使用的上游工具清单

| 网关私有源 | 上游工具 | 用途 |
| --- | --- | --- |
| `china_tax_search_evidence` | `search_evidence` | 候选文档检索，取 `result.payload` 命中数组 |
| `china_tax_get_source` | `get_source` | 按文档标识、文号或题名读取文档；为 `law` 解析 `canonical_document_id` |
| `china_tax_get_clause` | `get_clause` | 按内部 `source_id` 与定位符读取具体条款 |
| `china_tax_get_account_status` | `get_account_status` | 读取当前账号套餐与额度 |

未接入的上游工具：`check_validity`、`trace_relations`、`validate_citations`、`compare_source_versions`、`search_enterprise_context`、`submit_product_feedback`。其中反馈提交是写操作，其余按任务要求不直接扩展为对象能力。

## 响应解析与错误

- 优先读取 `structuredContent`；没有时解析首个文本内容项为 JSON；优先取 `result.payload`，兼容顶层 `payload`。
- `isError` 为真时按上游错误文本抛错；`resolve` 统一抛 `Error`，并按错误文本尽量标注 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`；地址无法解析时固定抛 `OBJECT_INVALID_REF`。
- 搜索命中数组以 `payload` 为数组为准；若上游把命中放在 `payload.hits` 也兼容。其余字段只读取文档中出现的 `canonical_document_id`、`primary_document_number`、`evidence_coordinate` 等，不伪造 ID。
- `links.document.ref` 与搜索结果的 `ref` 均使用上游返回的真实标识生成，不生成不可解析的引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录，入口为 `index.mjs`；运行环境需支持 ESM 与可选链，无 npm 依赖。
2. 将 `gateway.yaml` 合并进网关配置，并把 `CHINA_TAX_MCP_API_KEY` 注入网关进程环境。
3. 远程传输为 Streamable HTTP，固定地址 `https://mcpapi.caixiaoyun.com.cn/mcp`，超时 30 秒，所有源均为 `adapter_only: true`。

## 凭据要求

- 上游支持两种鉴权：Bearer MCP API Key，或客户端支持的 OAuth 2.1 动态注册授权。本适配器只通过固定请求头访问，因此需要 API Key。
- 网关会把 `env:CHINA_TAX_MCP_API_KEY` 的完整值原样写入 `Authorization` 请求头；请将环境变量设为完整的 `Bearer <你的 MCP API Key>`（包含 `Bearer` 前缀和空格）。
- 账号注册与授权由上游负责；据仓库文档，首次注册需要可接收短信的中国大陆 `+86` 手机号，调用额度与套餐以官网账户为准。本包不包含任何实际凭据。
- 未配置凭据或凭据无效时，搜索返回 `{ok:false,...}`，对象读取抛出 `OBJECT_AUTH_REQUIRED` 或不带该代码的鉴权错误，不会返回伪造数据。

## 未实测情况

- 制作本包时没有上游凭据，未实际连接 `https://mcpapi.caixiaoyun.com.cn/mcp` 做在线调用。
- 响应结构依据仓库文档中的工具契约与 MCP 通用结构化输出约定实现，以下细节尚未逐项验证：`search_evidence` 的 `result.payload` 是否始终为数组及命中项具体字段名、`get_source` 返回的 `canonical_document_id` 长度与字符集、`get_clause` 的 `payload` 字段布局、`get_account_status` 的返回字段名，以及业务日或额度限制时上游错误文本的具体措辞。
- `document=5237365` 与 `law=5237365/第二十三条` 来自上游公开文档的示例标识与条号，格式合理但未在真实凭据下逐项跑通；若实际 `locator` 需使用其他定位格式，应以首次真实调用的返回为准。
- 搜索候选的 `text` 依赖命中项的标题、文号、摘要或 `evidence_coordinate`；若真实响应字段名不同，需要按实际 schema 调整映射。
- 未实现跨页集合、关系图谱、引文逐字校验、版本比较、企业上下文等能力，因为它们不属于本次声明的业务对象，或上游未提供可验证的公开分页接口。
