# ai-4b388b4f · 中国 AI 合规与备案（条文级自查）

## 上游与地址

- 上游项目：`savantcat/savantcat-ai-compliance-mcp`（合尘猫 savantcat.cn），任务登记版本 `1.1.1`。
- 上游 MCP 端点：`https://savantcat.cn/mcp-compliance`，传输为远程 Streamable HTTP。
- 公开说明页：`https://savantcat.cn/answers/compliance/`。
- 本适配器标识：`ai-4b388b4f`；平台与适配器身份分离，引用统一写为 `ai-4b388b4f@<类型>=<标识>`。

## 对象与能力

- `answer`：单条合规原子问答，来自上游 `get_requirement`。引用形式支持两种：`answer=<slug>`（由搜索结果直接给出），或 `answer=<问题文本>`（先用 `list_topics` 精确匹配问题，未精确命中时再调用 `search_compliance` 取首条结果，最终仍通过 `get_requirement` 冷启动读取）。返回该条目的结论、法规依据、落地动作及正文等字段。
- `law`：某一部法规的指定条文原文，来自上游 `get_article`。引用形式为 `law=<法规名称>/<条号>`，例如 `ai-4b388b4f@law=生成式人工智能服务管理暂行办法/第一条`。
- 搜索：提供 `gateway.search:ai-4b388b4f` 搜索引擎，关键词直接调用上游 `search_compliance`，把命中条目转换为 `ai-4b388b4f@answer=<slug>` 引用；不调用任何写操作。

## 部署与凭据

- 按 `gateway.yaml` 部署即可：所有上游工具均为公开只读远程 HTTP 工具，无需 API Key、Cookie 或其他凭据。
- 若网关需要为不同原生工具分别建立绑定，`gateway.yaml` 已为 `get_requirement`、`list_topics`、`search_compliance`、`get_article` 各建立一个实例，并全部登记在扩展的 `mcp_sources` 下。
- 未声明密钥环境变量；无需填写任何实际凭据。

## 未实测情况

- 本适配器依据上游公开文档与节选源码编写，尚未在真实网关中对 `https://savantcat.cn/mcp-compliance` 进行端到端实测。
- 上游工具入参名（`slug`、`query`、`law`、`article`）及响应包装结构按公开说明与节选代码推断；实现已兼容 `structuredContent`、JSON 文本与常见数组字段（`topics`/`results`/`items`/`matches`），但仍需实测确认。
- `answer=<问题文本>` 依赖上游条目问题文本或检索排序；若上游无匹配项会返回 `OBJECT_NOT_FOUND`。优先使用搜索给出的 slug 引用以保证稳定定位。
- 上游内容用于企业自查参考，不构成法律意见。
