# arxiv-blazickjp

## 上游

- 上游项目：`blazickjp/arxiv-mcp-server`
- 固定版本：PyPI `arxiv-mcp-server==0.8.2`
- 上游协议：本地 stdio MCP 服务
- 数据来源：公开的 arXiv 检索服务，不需要 arXiv 账号或 API Key

## 地址

- 论文对象：`arxiv-blazickjp@paper=<arXiv ID>`
- 示例：`arxiv-blazickjp@paper=1706.03762`、`arxiv-blazickjp@paper=1512.03385`
- 地址接受新式标识（如 `2401.12345`）、旧式标识（如 `hep-th/9901001`）以及带版本后缀的标识；返回的 `id` 会去掉版本后缀，便于稳定引用。
- 搜索入口 ID：`gateway.search:arxiv-blazickjp`，返回可解析的论文引用。

## 部署

- 运行环境需要 `uv`/`uvx` 和 Python 3.11 以上版本；首次启动会下载上游包，需要可访问 PyPI 与 arXiv。
- 网关按 `gateway.yaml` 启动 `uvx --from arxiv-mcp-server==0.8.2 arxiv-mcp-server`，只读绑定 `search_papers` 工具。
- 论文解析与搜索均通过上游 `search_papers(query, max_results)` 完成：论文地址会用规范化后的 arXiv ID 检索并核对返回的 ID。

## 凭据要求

不需要凭据，也不需要设置任何密钥环境变量。上游未配置账号类认证。

## 未实测与限制

- 本适配器未在真实网关中联网实测，仅依据任务提供的上游 README、项目元数据和公开工具约定编写。
- 上游 README 将搜索描述为可选功能；若部署时关闭或无法使用搜索服务，论文解析和搜索入口都会失败，适配器不会伪造论文数据。
- 返回值只保留上游检索结果中的论文元数据；若上游响应缺少 ID 或标题，该条记录会被拒绝，而不会生成不可解析的引用或空壳对象。
