# 伊朗地震适配器（iran-earthquakes-599016b0）

## 上游

- 上游服务：`iran-quake-mcp` 0.2.3（MCP Registry 名称 `io.github.sepehr071/iran-quake-mcp`）
- 代码仓库：`https://github.com/sepehr071/iran-quake-mcp`
- 固定修订：`e5e174458e839b2d6764000f8e72e0b8152d7c3c`
- 数据来源：USGS（默认）、EMSC、伊朗地震中心 IRSC。三者事件 ID 不互通，不会合并；IRSC 仅提供最近约 20 条，并带省份名称。
- 传输方式：本地 `stdio`，上游为 Python 包，需要 `uv`/`uvx` 和 Python 3.10+，并能访问上游地震数据源。
- 该服务不是官方地震预警服务。

## 地址与对象

所有地址均以 `iran-earthquakes-599016b0@` 开头，下面只写对象部分：

| 对象 | 地址格式 | 示例 |
| --- | --- | --- |
| `earthquake` 单次地震 | `earthquake=<source>:<id>`，`<id>` 也可为 `latest` | `earthquake=usgs:latest` |
| `earthquakes` 地震集合 | `earthquakes=latest:<source>[:<limit>]` | `earthquakes=latest:usgs` |
| `earthquakes` 强震集合 | `earthquakes=significant:<source>[:<days>]` | `earthquakes=significant:usgs:30` |
| `stats` 活动统计 | `stats=<source>:<days>` | `stats=usgs:30` |

- `<source>` 可取 `usgs`、`emsc`、`irsc`。
- `earthquake=usgs:latest` 是便利别名：先取最新列表的第一条，再用其真实事件 ID 调详情。集合返回的 `ref` 使用上游真实 ID（地址中会做 URL 编码），不依赖之前的搜索或会话。
- `earthquakes=latest:<source>:<limit>` 的 `<limit>` 对应上游 `limit`，默认使用上游默认值。
- `earthquakes=significant:<source>:<days>` 的 `<days>` 默认 30。
- 搜索入口 `gateway.search:iran-earthquakes-599016b0` 按地点文本搜索 USGS 数据，返回单行文本结果和可冷启动读取的 `earthquake` 引用。该入口不暴露日期、震级、范围等额外筛选参数。

## 部署

`gateway.yaml` 已为上游 5 个只读工具分别绑定实例：

- `eq_latest` → `iran_quake_latest`
- `eq_search` → `iran_quake_search`
- `eq_significant` → `iran_quake_significant`
- `eq_detail` → `iran_quake_detail`
- `eq_stats` → `iran_quake_stats`

启动命令为：

```text
uvx --from iran-quake-mcp==0.2.3 iran-quake-mcp
```

适配器只通过 `ctx.mcp.call` 访问上述上游工具，不调用任何写操作。

## 凭据与网络

- 不需要 API Key、账号或 Cookie，凭据要求为空。
- 上游支持可选的 `IRAN_QUAKE_MCP_PROXY` 环境变量（HTTP 代理 URL 或逗号分隔列表）；`gateway.yaml` 未设置该项。需要代理时，可在对应 `transport` 下通过环境变量占位方式补充，不要把实际代理地址或凭据写进配置文件。
- 上游会忽略系统代理设置，网络不可达时相关工具会返回错误，适配器将其作为 `UPSTREAM_ERROR` 或搜索失败返回。

## 未实测说明

- 本适配器未在当前环境实际启动上游，也未联网验证 USGS、EMSC、IRSC 的实时响应。
- 材料没有附上游 5 个工具的完整 JSON Schema。实现依据 README 中的工具名和参数语义，使用 `source`、`id`、`days`、`place`、`limit` 等参数，并兼容 `structuredContent` 或 JSON 文本响应；列表字段兼容 `events`、`items`、`earthquakes`、`results`、`quakes`、`data`、`result`。
- 若上游 0.2.3 实际参数名或返回结构与此不同，需要按真实 Schema 调整 `index.mjs`。尤其是 `eq_search` 的 `place` 参数、`eq_detail` 的 `id` 参数以及 `eq_stats` 的 `days` 参数，应在上线前用真实 MCP 工具列表和一次只读调用确认。
- 未验证 IRSC 对历史搜索、强震列表和统计工具的实际可用范围；其公开说明仅保证最近约 20 条。
