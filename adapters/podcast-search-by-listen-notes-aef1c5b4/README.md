# Listen Notes 播客与单集检索适配器

适配器 ID：`podcast-search-by-listen-notes-aef1c5b4`

本适配器只暴露两类业务能力：一次自然语言搜索返回候选，以及凭对象引用直接读取指定播客、单集或发布方文字稿。搜索和读取互不依赖，读取对象不需要先调用搜索或记住会话状态。

## 业务输入与输出

### 搜索

调用方提交非空自然语言查询，并可提供 `recallLimit`。适配器默认最多返回 5 条、最多 10 条候选，为单行文本，避免一条候选被换行拆成多条。

输出为：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`
- 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`

`results[].text` 由上游结果的标题、发布方或所属播客、简介整理为一行。`results[].ref` 是可再次解析的业务引用，指向 `podcast` 或 `episode` 对象。适配器本身不替调用方筛选日期、语言、节目规模或联系人；Agent 可在读取候选对象后自行筛选。

### 对象读取

| 对象类型 | 地址格式 | 业务含义与输出 |
| --- | --- | --- |
| `podcast` | `podcast-search-by-listen-notes-aef1c5b4@podcast=<podcast_id>` | 按播客 ID 直接读取一档节目；`data` 为上游返回的播客对象。 |
| `episode` | `podcast-search-by-listen-notes-aef1c5b4@episode=<episode_id>` | 按单集 ID 直接读取该单集；`data` 为上游返回的单集对象。 |
| `transcript` | `podcast-search-by-listen-notes-aef1c5b4@transcript=<episode_id>` | 按单集 ID 读取发布方提供文字稿，不要求先读取单集；`data` 为上游响应。 |

读取成功返回 `{ type, data, links? }`。`data` 原样保留上游业务字段，适配器不猜测或补齐缺失字段。对象地址无效时抛出 `OBJECT_INVALID_REF`；上游鉴权、访问限制、未找到或响应异常分别映射为相应错误码。

`episode` 的 `links.transcript` 指向同一单集的文字稿读取；若单集数据包含所属播客 ID，则同时给出 `links.podcast`。`transcript` 的 `links.episode` 指回对应单集；若上游返回缓存分片游标，则给出 `links.next`，其地址为 `transcript=<episode_id>&cursor=<cursor>`。适配器只生成链接，不预取链接对象。

## 上游工具与中间转换

所有上游访问只通过 `ctx.mcp.call` 进行，且均为只读调用。

| 适配器用途 | 上游 MCP 工具 | 调用参数与转换 |
| --- | --- | --- |
| 搜索播客候选 | `search` | 传入 `q`、`type: "podcast"`、`page_size`。 |
| 搜索单集候选 | `search` | 传入 `q`、`type: "episode"`、`page_size`。 |
| 读取播客 | `getPodcastById` | 从 `podcast=<id>` 解析 `podcast_id`，直接传 `{ podcast_id }`。 |
| 读取单集 | `getEpisodeById` | 从 `episode=<id>` 解析 `episode_id`，直接传 `{ episode_id }`。 |
| 读取文字稿 | `getEpisodeTranscript` | 从 `transcript=<episode_id>` 解析 `episode_id`，直接传 `{ episode_id }`。 |
| 读取文字稿后续缓存分片 | `getResultPage` | 仅当文字稿响应带 `next_cursor` 且调用方访问 `cursor` 地址时，传 `{ cursor }`。 |

一次搜索会并行调用两次上游 `search`：一次找播客、一次找单集。随后按轮次交错合并两组结果，以引用去重，并按 `recallLimit` 截断，形成一次搜索的单行候选列表。这样播客联系线索和单集提及都能被发现，而不是把上游每个工具逐个暴露出去。

上游结果优先读取 `structuredContent`；没有时再解析 `content` 中的 JSON 文本。`getEpisodeTranscript` 如返回纯文本，会包装为 `{ text }`。上游 `isError` 会转为带错误码的异常，不会当作有效对象返回。文字稿返回的 `result_info.next_cursor` 只用于生成 `links.next`，不会被当作搜索偏移量，也不会触发额外预取。

## 没有暴露的概念

- `pull-request`：上游没有代码拉取请求或可独立读写的“PR 线索”实体。“PR leads”只是对播客搜索结果、节目制作人联系字段和节目元数据的业务解读；这些字段还受账号套餐限制。本适配器只返回真实播客候选，不伪造线索对象，也不发送外联邮件。
- `note`：播放列表条目备注依附于播放列表，上游没有按备注 ID 冷启动读取的工具。把播放列表中的一行伪装成独立备注对象会制造不可解析引用，因此未声明该类型。本次也未交付独立播放列表对象。
- 上游的播放列表写入、删除预览、按需转写、计费查询、卡片渲染、推荐和随机单集等工具不属于本适配器的最小只读职责，未逐一暴露。

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展包。
2. 上游为远端 Streamable HTTP MCP：`https://mcp.listennotes.com/mcp/`。`gateway.yaml` 中每个私有工具绑定都使用该地址，并把控制权保留在适配器层。
3. 上游要求 OAuth 授权。调用方需要拥有 Listen Notes 账号，并具备 Podcast API 访问能力，或通过 API 团队使用已有应用。授权后选择 Podcast API 应用；请求计入所选应用现有套餐、配额和计费。部分字段（如制作人邮箱、发布方文字稿）需要 PRO 或 ENTERPRISE 访问能力，且即使套餐支持也可能对个别结果不可用。
4. 网关配置只能放静态请求头，不能代替交互式 OAuth。部署环境必须通过外部方式完成授权，并把完整请求头值放入环境变量 `LISTENNOTES_MCP_AUTHORIZATION`，通常形式为 `Bearer <access_token>`。令牌和授权码不得写入仓库、提示词或日志。令牌过期后需要重新授权并更新该环境变量。
5. 上游 MCP 服务本身免费，但业务查询会使用所选 Podcast API 应用的配额和计费；适配器不提供缓存、调度监控或写入操作。

## 示例与未实测情况

- 搜索示例是业务查询文本，例如 `startup bootstrapping interviews`、`Cloudflare podcast mentions`。
- `episode` 和 `transcript` 的地址示例使用材料中给出的 Listen Notes 单集 ID `dc09fd798802477b8dba0ca1e10134fa`。该单集是否提供发布方文字稿仍取决于 Publisher 是否提供文本以及账号套餐权限；没有文字稿或权限不足时不能保证读取成功。
- `podcast` 的地址示例使用 Listen Notes 公共目录常用的播客示例 ID `4d3fe717742d485b8b920b7d4b2f5e36`。目录或权限变化时可能返回未找到或访问限制。
- 本适配器要求 OAuth，上游没有可在无凭据情况下稳定读取的业务动态数据，因此无法提供一个无凭据即可成功执行的示例。
- 本次交付依据给定材料中的工具说明和接口描述编写，未对真实远端 OAuth 连接执行在线调用验证。上线前应使用已授权环境至少验证 `search` 的参数与结果包装、三个对象读取工具的参数名和响应包装，以及文字稿后续分片游标；若实际网关字段不同，只需调整 `index.mjs` 的解析与参数映射，不应放宽引用校验或伪造数据。
