# Voxell Forge 主源文件与专利检索适配器

## 上游与地址

- 适配器 ID：`voxell-forge-primary-source-filings-c8c0dca4`
- 上游 MCP：`ai.voxell/forge`（Voxell Forge，仓库 `VoxellInc/forge-mcp`，版本线 `0.3.1`）
- 远端地址：`https://api.voxell.ai/mcp`，Streamable HTTP
- 使用的只读原语工具：`query_verified_docs`
- 检索的公开 Space：`sec_edgar_filings`（SEC EDGAR 文件）与 `uspto_patents`（USPTO 授权专利）

## 能力范围

本适配器只暴露搜索能力，不声明 `patent` 或 `filing` 对象。

原因是当前提供的上游节选只给出了语义检索类工具，没有给出按专利号、申请号或 SEC 归档号精确读取单条记录的工具与响应 Schema，也没有给出可稳定引用的文件或段落 ID。若把自然语言检索结果包装成可独立寻址的专利或文件对象，就必须猜测记录 ID、精确匹配规则或响应结构，因此没有这样做。上游的其他公开 Space、私有工作区语料、写入类操作和 X-Ray 审计均未接入。

搜索实现会并行调用 `query_verified_docs`，分别查询上述两个公开 Space，把上游返回的文本回答压成单行后作为结果文本；结果中的 `ref` 是指向 Voxell 公开在线演示页的 URL，按上游 README 已公开展示的 `?space=...&q=...#mcp-live-demo` 形式生成，用于人工复核，不是可解析的适配器对象引用。如果某个 Space 报错或没有返回文本，则该 Space 不贡献结果；两个 Space 都没有可用结果时返回 `ok:false` 和错误说明。

## 部署

将 `gateway.yaml` 片段合并到网关配置。该片段只绑定一个上游工具 `query_verified_docs`，由扩展 `voxell_forge_filings_c8c0dca4` 引用。网络需能访问 `https://api.voxell.ai/mcp`，网关侧单次调用超时为 30 秒。

## 凭据要求

公开 Space 的检索无需凭据，因此网关配置中没有认证头。上游 README 说明私有工作区语料可使用 `FORGE_API_KEY`，也可通过 `Authorization: Bearer ...` 传入；本适配器未配置、未使用该可选密钥，也不会读取或输出任何实际凭据。

## 未实测与限制

- 未对线上上游执行真实调用：本适配器仅依据所给 README、registry 元数据和 `query_verified_docs` 的输入 Schema 编写。
- 上游工具成功时的文本内容格式未在材料中给出，代码按 MCP 常见的 `content[].type === "text"` 取文本；若上游只返回其他内容形态，可能表现为“无可用结果”。
- 公开在线演示 URL 的参数形式来自上游 README 的示例，未验证带任意查询时页面行为是否稳定。
- 未验证实时可用性、回答准确性、限流、配额、跨域策略或上游版本变化。
- 未接入 `FORGE_API_KEY` 对应的私有 Space，也未验证任何认证场景。
- 并发调用两个 Space 会放大上游请求量；`options.recallLimit` 只限制最终返回的 Space 结果数量，并映射为每次查询的 `top_k`，且保持在 1 至 20。取消信号只在调用前后检查，不能保证中断已经发出的上游请求。
- 这是检索回答适配器，不是专利或 SEC 文件的完整结构化台账；返回文本可能包含模型综合内容，使用前应通过公开页面或原始来源复核。
