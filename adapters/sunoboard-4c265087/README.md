# SunoBoard 适配器（sunoboard-4c265087）

## 上游与地址

- 上游 MCP：SunoBoard，MCP 名称 `com.sunoboard/sunoboard`，仓库 `YellowKode-Academy/suno-mcp`。
- 托管地址：`https://mcp.sunoboard.com/mcp`（Streamable HTTP）。
- 本适配器实际采用上游 npm 包 `@yellowkode/suno-mcp@1.1.4` 的本地 stdio 启动方式，因为节选材料明确记录了 `SUNO_API_KEY` 环境变量用法，但没有给出托管地址所需的请求头或 OAuth 细节。
- 网关部署片段见 `gateway.yaml`，通过 `npx -y @yellowkode/suno-mcp@1.1.4` 启动。需要 Node.js 18+ 与可访问 npm 的网络。

## 凭据要求

- 必须设置环境变量 `SUNO_API_KEY`。网关配置只引用 `env:SUNO_API_KEY`，不包含真实密钥。
- 上游 README 说明密钥有两种：SunoBoard 的 `sb_` 前缀密钥，或 sunoapi.org 的 BYOK 密钥。`search_library`、`list_models` 等 SunoBoard 扩展能力需要 `sb_` 密钥；本适配器未验证其他类型密钥能否调用。
- 使用 `search_library` 可搜索公共曲库，上游文档称该查询免费，但仍需通过服务器配置的 SunoBoard 密钥访问，不能据此认为存在无需凭据的读取方式。
- 未进行在线实测，未验证密钥权限、配额、会员状态或地区限制。

## 对象与能力

- `track`：`sunoboard-4c265087@track=<taskId>`，调用上游 `get_music_status` 查询某个音乐/音效生成任务。任务 ID 必须来自用户已有记录或上游返回结果。
- `recent`：`sunoboard-4c265087@recent=<页码>`，调用 `list_recent_music`（参数 `page`、`limit`），返回当前账号最近生成的曲目引用列表，`links.prev/next` 提供翻页。每页固定 20 条。
- 搜索：`gateway.search:sunoboard-4c265087`，调用 `search_library`，按关键词返回公共曲库中的曲目引用。查询参数使用 `{query}`。
- manifest 中的 `task_123` 仅用于展示可接受的引用格式，不是已核实的线上曲目 ID；搜索结果和最近列表中的引用由上游返回的 ID 动态生成。

## 安全与边界

- 仅绑定并调用只读工具：`get_music_status`、`list_recent_music`、`search_library`。
- 不实现 `generate_music`、`generate_sfx`、`wait_for_music`、项目移动等生成或写入操作。
- 所有上游访问都经过 `ctx.mcp.call`；未直接调用 HTTP、未读取环境变量、未添加依赖。
- 上游错误统一转为异常；认证类错误标记为 `OBJECT_AUTH_REQUIRED`，曲目查询的其他工具错误标记为 `OBJECT_NOT_FOUND`，网络或响应格式问题使用 `OBJECT_UPSTREAM_ERROR` / `OBJECT_INVALID_RESPONSE`。搜索失败返回 `{ok:false}`。

## 未实测与假设

- 节选没有包含 `get_music_status`、`list_recent_music`、`search_library` 的完整输入/输出 Schema，也没有给出实际响应样例。
- `search_library` 的 `query` 参数名由工具语义推断，未在材料中看到字段定义；如上游实际使用其他参数名，需要按真实 Schema 调整。
- ID 字段兼容 `taskId`、`task_id`、`id`、`trackId`、`track_id`；列表字段兼容 `items`、`tracks`、`results`、`data`、`list`、`songs`、`records` 及一层嵌套。若实际响应结构不同，集合与搜索结果会因无法识别而报错，不会伪造引用。
- 翻页优先读取 `hasMore`/`has_more`、`total`/`totalCount`/`total_count`、`totalPages`/`total_pages`/`pages`；均不存在时按“本页满 20 条则有下一页”处理，可能产生一个空末页。
- 未调用真实上游，未验证 stdio 启动、鉴权失败提示、翻页行为和搜索结果字段；部署前应使用有效密钥对上述三个工具逐一冒烟测试。
