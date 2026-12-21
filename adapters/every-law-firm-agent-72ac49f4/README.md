# Every Law Firm Agent 适配器

## 上游与身份

- 平台：Every Law Firm Agent，律所 AI 任务目录，站点为 https://everylawfirmagent.com/ 。
- 上游仓库：https://github.com/sammollaei/everylawfirmagent ，本适配器依据其 MCP 说明与工具 Schema 编写。
- 适配器 ID：`every-law-firm-agent-72ac49f4`。这是适配器身份，不是上游平台名称。
- 上游 MCP 地址：`https://mcp.everylawfirmagent.com/mcp`，Streamable HTTP，JSON 响应，无会话、无鉴权、只读。
- 本适配器只使用 `search_tasks` 与 `get_task`，不调用任何写操作。

## 对外地址与能力

- 任务对象：`every-law-firm-agent-72ac49f4@task=<slug>`，例如 `every-law-firm-agent-72ac49f4@task=after-hours-voice-intake`。冷启动时直接调用上游 `get_task(slug)`，不依赖搜索或会话历史。
- 搜索入口：`gateway.search:every-law-firm-agent-72ac49f4`，调用上游 `search_tasks`，返回 `task` 引用及单行摘要；`recallLimit` 会传给上游 `limit`，范围限制为 1 到 200。
- 任务数据保留上游 `get_task` 返回的任务字段；若上游结果顶层带有 `license`、`attribution`、`disclaimer`，会合并到对象数据中。
- 目录描述里的 `review` 对应任务内的 `human_review_checkpoint`，没有独立上游地址，因此随 `task` 对象返回，不另造引用。
- `law` 没有可验证的按 ID 单独读取工具，未单独建模。`list_departments`、`get_rules`、`get_task_skill`、`list_packs`、`get_pack` 未绑定到对外能力。

## 部署

将 `gateway.yaml` 片段加入网关配置即可。两个绑定都是远端 HTTP MCP 源，分别对应原生工具 `search_tasks` 和 `get_task`，标记为 `adapter_only`，由 `index.mjs` 中的搜索入口和 `resolve` 调用。无需本地安装包或启动 stdio 进程。

## 凭据要求

无。上游无需认证，本适配器的网关配置不需要环境变量、请求头或密钥。未包含任何实际凭据。

## 未实测说明

本次交付未联网实测上游端点，也未执行线上搜索或逐条读取任务。仓库说明与 Schema 确认了工具名、入参和远端地址，但节选未展示实际响应 JSON 的完整外层结构。

`index.mjs` 因此对响应做保守解包：优先读取 MCP `structuredContent`，否则解析文本内容中的 JSON；`get_task` 识别顶层任务对象或 `task`、`item`、`result`、`data` 下的任务；`search_tasks` 识别数组结果或 `tasks`、`results`、`items`、`data` 等常见列表字段。上线前应对 `search_tasks` 与 `get_task` 各做一次真实调用，确认字段名与列表包裹层是否符合预期；若上游响应结构不同，只需调整解包辅助函数。上游将“未找到”映射为 `OBJECT_NOT_FOUND`，其余上游失败或非 JSON 响应当作错误抛出或返回搜索失败，不会生成空壳任务。

数据署名：Every Law Firm Agent (https://everylawfirmagent.com)，数据许可 CC BY 4.0；上游代码许可 MIT。使用上游结果时请保留其免责声明与署名。
