# Tomesphere 单源适配器（tomesphere-937f5740）

## 范围与业务对象

适配器只暴露两种业务能力：一次论文搜索返回候选，一次论文读取返回指定论文。对象类型为 `paper`，搜索实现为 `provides: ["search"]` 的 `gateway.search:tomesphere-937f5740`。

未实现 `citation` 对象。所给证据只明确了 `search_papers`、`get_paper` 和 `get_full_text` 的名称或文本格式，没有提供可核实的引用查询工具名、参数和响应格式；因此不猜测工具接口，也不把没有数据来源的对象写入清单。

## 搜索

- 业务输入：查询字符串 `query`；运行时的 `options.recallLimit` 可选，表示期望召回数量。
- 上游工具：`search_papers`。
- 参数转换：非空查询去除首尾空白；`recallLimit` 转为 `k`，默认 10，最小 1，最大 20。未指定候选语言、平台或时间范围，不擅自增加筛选条件。
- 上游响应解析：`search_papers` 返回文本。识别 `No papers found for query:` 为空结果；按行解析 `- [论文标识] 标题与出版信息` 条目；`Tomesphere could not answer` 或其他不符合格式的响应作为失败处理。
- 业务输出：`ok: true` 时返回单行文本候选数组。每项包含 `ref` 与该行实际标题、年份、 venue、作者等信息；条目标识经 URL 编码写入 `paper=<标识>`，保证 `resolve` 可直接冷启动读取。条目之间不会用换行拼成一个候选。
- 失败输出：`ok: false`，包含 `latencyMs` 和 `error: {kind: "api", message}`。空查询在调用上游前拒绝。
- 翻页与数量：上游搜索响应只提供候选文本，没有可核实的独立游标或页码字段，因此不做伪造翻页；调用者通过 `recallLimit` 控制召回数量。

## 论文读取

- 业务输入：对象地址中的 `paper=<论文标识>`。地址形如 `tomesphere-937f5740@paper=1706.03762`。标识可带 URL 编码；例如搜索结果中的 DOI 会被编码，读取时由适配器解码，不需要调用者另取内部 ID。
- 上游工具：`get_paper`，参数为 `{id}`。
- 上游响应解析：`get_paper` 返回 Markdown 式文本，第一处 `# 标题` 为论文题名，`## Abstract` 之前的一行作为作者与出版信息，之后的内容作为摘要。`No paper found` 转为 `OBJECT_NOT_FOUND`；无法识别的响应抛错，不把工具错误或空文本伪装成论文。
- 业务输出：`type: "paper"` 的对象数据，字段为 `id`、`title`、`metadata`、`abstract`。上游明确返回 `(no abstract available)` 时，`abstract` 归一为空字符串。
- 地址错误：不符合 `paper=<非空标识>` 或编码解析失败时返回 `OBJECT_INVALID_REF`。
- 冷启动：读取只依赖地址中的论文标识和 `get_paper`，不依赖先前搜索、会话、工具列表或内部 ID。

## 上游工具与网关绑定

- `tomesphere_search` 只绑定原生工具 `search_papers`，仅供适配器内部使用，标记 `adapter_only: true`。
- `tomesphere_paper` 只绑定原生工具 `get_paper`，同样为私有绑定。
- 两个绑定均通过 HTTP 访问公开的 `https://mcp.tomesphere.com/api/mcp`，超时为 30000 毫秒。
- `extensions` 的键严格使用清单中的 `adapterId`：`tomesphere-937f5740`。

## 部署与凭据

1. 将 `index.mjs`、`asg-extension.json` 和 `gateway.yaml` 的片段按平台约定部署；`gateway.yaml` 片段需合并到网关已有配置中，不能覆盖其他扩展。
2. 网关需具备加载 ESM 入口及通过 MCP HTTP 传输调用上游的能力。入口为纯 JavaScript，无额外依赖，不需要构建。
3. 所给仓库文档说明该 Tomesphere 托管端点为免费、无需账户的公开端点，因此当前配置不要求凭据，也没有 Authorization 请求头。若实际部署时平台要求令牌，应由部署方通过环境变量注入网关支持的头配置，不应把实际密钥写入本文件或仓库。
4. 搜索与读取均要求能访问 `mcp.tomesphere.com`。网络失败、上游超时或 MCP 调用错误会作为失败返回或抛出，不会回退到其他来源。

## 未实测情况

本次交付依据所给仓库节选和接口说明编写，没有在真实网关或上游服务上执行联调，也没有实际调用 `search_papers`、`get_paper` 验证当前在线版本。以下事项需部署后确认：

- 托管服务当前是否仍无需认证，以及 HTTP MCP 传输是否与网关实现兼容。
- `search_papers` 对 `k` 的实际上限是否仍至少为 20；若更小，需要按网关错误信息调整。
- 上游是否改变条目文本格式、错误提示或 `get_paper` 的 Markdown 标题层级。当前解析器只在已证实的文本格式上工作，格式变化会显式报错而不是返回错误数据。
- 示例 `tomesphere-937f5740@paper=1706.03762` 及搜索示例在部署网络中的实际可读性。
- 取消信号由运行时传入，但当前调用契约未提供额外的取消参数，请求取消行为最终取决于网关与 MCP 传输层的超时和中断处理。
