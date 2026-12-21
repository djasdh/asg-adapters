# FlowLeap Patent AI 适配器

本适配器把 FlowLeap Patent AI 托管 MCP 服务中的三个只读能力映射为可独立寻址的业务对象：

| 对象 | 地址示例 | 上游工具 | 业务含义 |
|---|---|---|---|
| `patent` | `flowleap-patent-ai-d77a4652@patent=US6285999B1` | `get_patent_summary` | 单件专利摘要、法律状态、同族与期限 |
| `citation` | `flowleap-patent-ai-d77a4652@citation=US6285999B1` | `get_citations` | 指定专利的前向引用报告 |
| `portfolio` | `flowleap-patent-ai-d77a4652@portfolio=Samsung%20Electronics` | `patstat_portfolio` | 单个申请人的 PATSTAT 专利组合 |

`citation` 地址中的编号表示“被引专利”，报告的是一组引用该专利的文献；`portfolio` 的申请人名称应进行 URL 编码。

## 上游与地址

- 上游：FlowLeap Patent AI，仓库 `flowleap-ai/flowleap-mcp`
- MCP 地址：`https://api.flowleap.co/mcp`
- 传输：Streamable HTTP
- 认证：OAuth 2.1，使用 FlowLeap 账号，作用域为 `patent-data`
- 上游声明为只读服务；本适配器只调用 `get_patent_summary`、`get_citations` 和 `patstat_portfolio`

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 网关的扩展配置目录。
2. 保持 `gateway.yaml` 中的远端 MCP 地址不变。
3. 为网关配置 FlowLeap 的 OAuth 2.1 授权，使远端 MCP 请求携带有效的 `patent-data` 访问令牌。

本包没有内置静态 API Key，也没有在 `gateway.yaml` 中填写任何实际凭据。若网关只支持静态请求头而不支持 OAuth 流程，需要由部署方在可信环境中完成 OAuth 授权，并按网关所支持的认证方式注入访问令牌。不要将真实令牌写入仓库、清单或 YAML。

## 行为说明

- `patent` 调用 `get_patent_summary`，请求参数为 `patent_number`；成功时返回上游摘要对象，并给出同一专利的 `citation` 链接。
- `citation` 调用 `get_citations`，请求参数为 `patent_number`；若上游返回数组，则包装为 `{ patentNumber, citations }`，并链接回被引专利。
- `portfolio` 调用 `patstat_portfolio`，请求参数为 `applicant`；若上游返回数组，则包装为 `{ applicant, portfolio }`。
- 上游错误文本包含认证失败特征时返回 `OBJECT_AUTH_REQUIRED`；其他上游失败返回 `UPSTREAM_ERROR`。
- 地址格式或编码错误返回 `OBJECT_INVALID_REF`，响应不是可解析 JSON 对象时返回 `OBJECT_INVALID_RESPONSE`。
- 适配器不暴露全文检索、OCR、翻译、分析 SQL 或其他未列入本包的工具。上游虽有 `search_patents` 等搜索工具，但证据节选未给出其完整入参和返回 Schema，因此没有将其声明为搜索能力。

## 未实测情况

当前材料不包含 FlowLeap 账号、OAuth 客户端或访问令牌，因此未进行真实登录和线上调用验证，也未验证三个工具的完整响应结构。工具名称和业务用途来自上游 README；节选未附完整入参 JSON Schema，`patent_number` 与 `applicant` 是按工具语义使用的最小参数名，接入真实账号后应核对一次工具 Schema。适配器对响应采取保留上游对象、必要时包装数组的策略，不依赖先前的搜索、会话或工具列表。
