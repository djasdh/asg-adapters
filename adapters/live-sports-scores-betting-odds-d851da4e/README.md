# live-sports-scores-betting-odds-d851da4e

## 上游与地址

- 注册表项：`ai.greyridgesignals/sports-scores-mcp`，注册表版本 `0.4.1`。
- 上游仓库：`https://github.com/rezearcher/sports-scores-mcp`。
- MCP 地址：`https://sports-scores-mcp.sigrunner.workers.dev/mcp`，Streamable HTTP，文档描述为无状态服务。
- 材料中可确认的原生工具只有 `get_live_scores`、`get_scores_by_date`、`list_sports`。

## 提供的对象

### `scoreboard`

地址格式：

- `...@scoreboard=live`
- `...@scoreboard=live:soccer`
- `...@scoreboard=date:2026-11-11`
- `...@scoreboard=date:2026-11-11:soccer`

`live` 调用 `get_live_scores`，日期范围调用 `get_scores_by_date`。带项目过滤时，先调用 `list_sports` 校验项目或别名，再调用对应的比分工具。日期必须是有效的 `YYYY-MM-DD` 日历日期；日期没有赛事时返回 `count: 0` 和空 `events`，不视为错误。

`events` 保留上游返回的原始赛事对象，不重命名字段。这样不需要猜测材料中未给出的比分、球队或状态字段名。

### `sport`

地址格式：`...@sport=soccer`、`...@sport=nba`。

通过 `list_sports` 查找受支持的运动项目过滤器或常见别名。匹配时忽略大小写、空格、下划线和连字符差异。`matched` 是上游列表中的原始条目或别名映射记录。

## 为什么没有其他对象

- 材料只说明有比分、日期赛程和运动项目列表能力，没有给出单场比赛的稳定 ID，因此不生成逐场比赛引用；比赛行内嵌在 `scoreboard.events` 中。
- 没有文档化的分页参数或分页游标，因此未实现翻页。
- 注册表元数据中的 `news`、`access-token`、`api` 没有对应的已确认工具、对象 ID 或响应 Schema。新闻、赔率、伤病等能力不在本次证据内，未实现。
- 没有可按关键词查询赛事的工具；`provides` 为空，不注册搜索能力，也不猜测搜索接口。

## 部署

1. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并到网关配置。
2. 三个原生工具分别绑定到独立实例 `live_sports_scores_live_scores`、`live_sports_scores_by_date`、`live_sports_scores_list_sports`，并全部挂到本适配器的 `mcp_sources`。
3. 适配器为无依赖的单文件 ESM，入口是 `index.mjs`，由网关直接加载，不需要 `npx` 或本地安装上游包。
4. 上游超时配置为 30000 ms。

## 凭据要求

上游 README 标明该托管端点为 keyless，无需 Access Token 或 API key；`gateway.yaml` 中没有 `Authorization` 头，也没有 `env:` 密钥占位符。TheSportsDB 的免费访问 key 由上游服务内部处理，不出现在适配器中。适配器不读取环境变量或密钥；若上游未来改为需要鉴权，本版本未实现该流程，调用会在上游返回错误时以 `UPSTREAM_ERROR` 暴露。

## 解析与错误

- 优先读取 MCP 结果的 `structuredContent`；没有时解析 `content` 中的 JSON 文本。
- 比分列表从 `events`、`items`、`scores`、`games`、`data` 等常见容器以及直接数组字段中定位；找不到列表时尝试识别显式的 `count: 0` 或 `total: 0`。
- 可能抛出的错误码：`OBJECT_INVALID_REF`（地址或日期格式无效）、`OBJECT_NOT_FOUND`（项目或别名不存在）、`UPSTREAM_UNAVAILABLE`（调用上游失败）、`UPSTREAM_ERROR`（上游返回错误或无法解析的数据）。

## 未实测说明

本次交付没有联网调用该端点。`scoreboard=live:soccer` 的形式来自上游 README 的调用示例；`date:2026-11-11` 仅用于展示日期格式，未确认该日是否有赛事。`get_live_scores`、`get_scores_by_date`、`list_sports` 的完整 JSON Schema 和样例响应未包含在材料中，尤其是 `list_sports` 的精确外层结构和赛事记录的包裹键；实现已做通用容器查找，但仍可能在真实响应结构下需要调整。生产网关加载、超时行为、上游限流与端点当前可用性也未实测。
