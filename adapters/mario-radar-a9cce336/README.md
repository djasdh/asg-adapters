# Mario Radar 单源适配器（mario-radar-a9cce336）

本适配器只通过 `ctx.mcp.call` 只读访问上游 Mario Radar MCP，不写告警处置结果、不改通知渠道、不创建项目、不调用本地命令。它提供三个业务对象和一个目录搜索能力。

## 业务输入与输出

### 搜索：Mario Radar 目录

- 业务输入：搜索词 `query`，至少 3 个字符；`options.recallLimit` 控制返回候选数，最多 10 条；`options.signal` 用于取消。
- 上游工具：`mario_find_service`，参数 `{ "query": "..." }`。
- 中间转换：读取 MCP 返回的 `structuredContent`；没有时尝试把文本响应解析为 JSON，否则按列表行解析候选标识。
- 业务输出：单行 `text` 的候选数组，每条 `ref` 形如 `mario-radar-a9cce336@package=<编码后的名称或slug>`。候选不预取详情。
- 错误：上游或凭据失败时返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`。

### package：目录条目

- 地址：`mario-radar-a9cce336@package=<名称或slug>`。
- 业务输入：目录中的服务或软件包名称、slug。
- 上游工具：`mario_find_service`，参数 `{ "query": "<名称或slug>" }`。
- 中间转换：从返回的 JSON 对象或文本列表中提取候选，按名称、slug、ID 等别名做大小写无关的精确匹配。没有精确匹配时抛 `OBJECT_NOT_FOUND`；多个不同条目同名时抛 `OBJECT_INVALID_REF`，不取近似结果或第一项。
- 业务输出：`{ type:"package", data }`。`data` 保留上游返回的字段，并统一提供字符串 `id` 和单行 `text`。

### project：项目及其告警工作表

- 地址：`mario-radar-a9cce336@project=<项目名或ID>[?page=<页码>]`。
- 业务输入：项目名或项目 ID，可选正整数页码。
- 上游工具：`mario_alerts`，参数 `{ "project": "<项目名或ID>" }`；指定页码时追加 `page`。
- 中间转换：把上游返回的 JSON 或文本包装为项目对象；`data.id` 优先使用上游项目 ID，否则使用地址中的项目名。仅当上游返回的结构化结果明确给出页码、总页数或 `hasNext`/`hasMore` 时，才在顶层 `links.next`/`links.prev` 生成后续和上一页引用，不预取、不根据未说明的文本格式猜测分页。
- 业务输出：`{ type:"project", data, links? }`。`data` 包含 `id`、`name`、`page`、`text` 及上游项目工作表的其他字段。

### alert：单条安全告警工作表

- 地址：`mario-radar-a9cce336@alert=<告警ID>`。
- 业务输入：告警 ID。
- 上游工具：`mario_alerts`，参数 `{ "id": "<告警ID>" }`。
- 中间转换：把上游某一告警的 JSON 工作表或文本工作表包装为对象；不解析文本中的内部引用，也不主动读取关联项目或日志。
- 业务输出：`{ type:"alert", data }`。`data.id` 为请求的告警 ID，`text` 为单行化后的上游返回内容，若上游返回 JSON 对象则保留其字段。

## 错误与凭据

- 上游要求 `Authorization: Bearer <Mario Radar 账户密钥>`。`gateway.yaml` 只使用 `env:MARIO_API_KEY` 占位，不在仓库中保存任何实际密钥。
- 上游返回或传输异常包含未授权、无效密钥、缺少密钥、401、403 等信号时，对象读取抛 `OBJECT_AUTH_REQUIRED`；搜索返回 `ok:false` 的 API 错误。
- 上游明确表示不存在、没有告警、没有匹配项时，对象读取抛 `OBJECT_NOT_FOUND`。
- 其他上游错误按读取失败处理，不把错误文本包装成正常对象。

## 上游工具与绑定

`gateway.yaml` 为每个原生工具单独绑定一个私有实例，并全部列入扩展的 `mcp_sources`：

- `mario_radar_alerts` → `mario_alerts`：读取项目工作表或单条告警。
- `mario_radar_find_service` → `mario_find_service`：搜索 Mario Radar 目录，并用于 package 的精确复核。

未绑定写工具 `mario_verdict`、`mario_set_channel`、`mario_remove_channel`、`mario_badge`，也未绑定本地工具 `mario_connect`、`mario_exposed`。`mario_channels` 不属于本次声明的三个业务对象，未对外暴露。

## 部署

1. 将四个文件放入扩展包目录，保持入口为 `index.mjs`。
2. 在网关环境变量中设置 `MARIO_API_KEY` 为有效的 Mario Radar 账户密钥。
3. 网关按 `gateway.yaml` 通过 Streamable HTTP 连接 `https://marioradar.com/mcp`，超时 30 秒；无需 npm 包或本地进程。
4. 搜索入口标识为 `gateway.search:mario-radar`，与 manifest 的 `search_engines[0].id` 一致。

## 示例值与未实测情况

- `package=lodash` 展示公开软件包名称的地址格式，可在配置有效账户密钥后通过 `mario_find_service` 精确复核。
- `alert` 与 `project` 属于账户数据，不保证示例值存在于任意账户；它们分别展示告警 ID 与项目名/ID 的地址格式，实际值应从账户返回的项目工作表或告警列表中获得。
- 未使用真实 Mario Radar 密钥对线上服务做端到端实测。代码优先使用 MCP 结构化结果；对仅返回文本的情况做了通用列表与字段解析，但上游实际文本排版未在材料中给出，部署后应以真实响应核验候选解析、告警定位和分页行为。
