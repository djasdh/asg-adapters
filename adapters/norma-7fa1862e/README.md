# norma-7fa1862e — Norma MCP 单源适配器

本适配器把 Norma MCP 的俄罗斯法律能力整理为业务原子能力：一次搜索返回候选，一次对象读取返回法律条目或引用核查结果。业务能力不要求调用者先获取内部 ID、预先搜索或保持会话，只要拿到合法 ref 即可冷启动读取。

## 平台与身份

- 平台：Norma MCP（`https://connector.normamcp.ru/mcp`，Streamable HTTP，OAuth 登录，服务界面为俄语）。
- 适配器身份：`norma-7fa1862e`。
- 业务对象：`law`、`citation`。
- 搜索能力：`gateway.search:norma`。
- 私有上游源键：`norma7fa_search`、`norma7fa_read_node`、`norma7fa_verify`。

## 上游工具与映射

| 业务能力 | 上游工具 | 说明 |
|---|---|---|
| 搜索候选 | `norma_search` | 混合检索法规、解释与实践条目；适配器只取查询文本和召回上限，返回可读取的 `law` 候选。 |
| 读取法律条目 | `norma_read_node` | 按请求参数读取法规、条款、段落或附录，可带日期读取历史版本。 |
| 引用核查 | `norma_verify_response` | 检查给定文本中引用的规范是否存在、日期上是否有效、引文是否精确。 |

适配器没有把 `norma_search_practice`、`norma_get_stratified_pack`、`norma_case_status`、`norma_legal_relations` 等其他上游工具逐个暴露；这些能力未在本次对象范围内实现。

## 业务输入与输出

### 搜索：`engine.runtime.search`

- 输入：`query`（必填业务查询文本）；`options.recallLimit`（可选召回上限，默认 10，最大 50）；`options.signal`（取消信号）。
- 上游调用：`ctx.mcp.call('norma7fa_search', { query })`。
- 中间转换：从上游返回的数组或常见结果容器（`results`、`items`、`hits`、`norms`、`documents`、`data`、`list`）中提取条目；从条目中抽取可寻址的标量字段，按 URL 查询串编码为 `law=<urlencoded-query>`；标题、名称、摘要等合并为单行文本。
- 输出：成功时返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。每条结果只有一行文本，避免被拆成多个候选。
- 不预取：搜索结果仅生成 `law` 引用，不自动读取正文。

### 读取法律条目：`resolve('law=...')`

- 地址：`norma-7fa1862e@law=<urlencoded-query>`。查询串直接承载传给 `norma_read_node` 的参数，例如 `act`、`article`、`part`、`date`，或上游搜索结果提供的节点标识字段。
- 输入：ref 中 `law=` 后的查询串；解析为字符串参数对象。
- 上游调用：`ctx.mcp.call('norma7fa_read_node', args)`。
- 输出：`{ type: 'law', data }`，`data` 为上游返回的条目内容。
- 错误：非法地址抛 `OBJECT_INVALID_REF`；空结果抛 `OBJECT_NOT_FOUND`；上游鉴权失败映射为 `OBJECT_AUTH_REQUIRED`；其他上游失败为 `OBJECT_UPSTREAM_ERROR`。
- 关联对象：本次不生成 `links`，不提前读取引用核查结果。

### 引用核查：`resolve('citation=...')`

- 地址：`norma-7fa1862e@citation=<urlencoded-query>`，必须包含 `text`，可选 `date`。
- 输入：`text`（待核查文本）、`date`（可选业务日期，例如 `2024-01-01`）。
- 上游调用：`ctx.mcp.call('norma7fa_verify', { text, date? })`。
- 输出：`{ type: 'citation', data }`，`data` 为上游核查结果。
- 错误码与 `law` 一致；缺少 `text` 时抛 `OBJECT_INVALID_REF`。

## 必要中间转换

1. `law` 和 `citation` 地址采用 URL 查询串表达业务参数，适配器用 `URLSearchParams` 编码和解码，不伪造内部 ID。
2. 搜索候选只在存在可寻址标量字段时才生成引用；无法寻址的条目会被跳过，不生成不可解析的 ref。
3. 上游响应优先读取 `structuredContent`；没有时解析 `content[].text` 中的 JSON；若是纯文本则包装为 `{ text }`；`isError` 响应转为错误，不伪装为对象数据。
4. 所有读取均通过 `ctx.mcp.call` 只读完成，不使用其他网络通道、不写文件、不添加依赖。

## 部署

1. 将四个文件按 V1 扩展包结构部署：`asg-extension.json`、`index.mjs`、`gateway.yaml`，本说明文件随包保留。
2. `gateway.yaml` 已为三个原生工具分别绑定独立实例，并放入 `search.sources`；`extensions` 键严格为 `norma-7fa1862e`，`mcp_sources` 均属于该扩展声明的源。
3. 网关需支持带 `Authorization` 的远程 Streamable HTTP MCP 源，并支持取消信号传递；上游超时按 60 秒配置。

## 凭据要求

- Norma MCP 是付费远程服务，需要 OAuth（邮箱）登录；首次连接有 7 天试用，之后为付费订阅，具体条款以 `https://normamcp.ru` 为准。
- 适配器不包含任何实际凭据。`gateway.yaml` 中仅使用 `env:NORMA_MCP_AUTHORIZATION` 占位。
- 部署前需先在 Norma MCP 完成 OAuth 授权，将得到的访问令牌按 `<Bearer token>` 形式写入环境变量 `NORMA_MCP_AUTHORIZATION`（注意值是完整的 `Bearer ...`，不是裸令牌）。若网关自身支持交互式 OAuth，也可由网关管理该头，但本片段只声明环境变量占位。
- 未登录、试用到期或订阅失效时，上游会拒绝调用；适配器会尽量把这类错误映射为 `OBJECT_AUTH_REQUIRED`，搜索则返回 `ok: false`。

## 未实测与假设说明

- 本次材料只有工具名称、功能说明和服务地址，未提供三个工具的完整 JSON Schema，也没有可用凭据，因此未对上游进行真实调用测试。
- 参数名按仓库文档描述的业务维度使用（查询用 `query`，读取用 `act`、`article`、`part`、`date` 或搜索结果中的节点字段，核查用 `text`、`date`）。若上游实际字段名或响应结构与文档描述不一致，需要在拿到真实工具 Schema 和一次授权调用结果后调整 `ARG_KEYS`、搜索参数和结果提取键。
- 搜索响应结构和结果字段未公开；适配器对常见容器和字段做了保守兼容，只保留能形成地址的候选。未验证所有结果都会包含可寻址字段。
- 仓库自身在工具列表和部分文档处标注了“TODO(owner) 需与最新工具组成核对”，上游工具可能变化；本适配器仅依赖本说明中列出的三个工具。
- 没有凭据时可验证的范围仅限扩展包结构、地址解析、错误映射和响应包装逻辑；真实读取 `law` 与 `citation` 示例需在完成 OAuth 且订阅有效后验证。
