# GoodWatch 适配器（adapterId: `goodwatch-e972fd20`）

## 1. 身份与上游

- 适配器 ID：`goodwatch-e972fd20`（平台与适配器身份分开，manifest、扩展键均使用该 ID）。
- 上游：GoodWatch MCP，registry 标识 `app.goodwatch/mcp`，仓库 `alp82/goodwatch-monorepo`，revision `4620999bb10c9cd22d37192865d4ade115a62d93`。
- 远端 MCP 地址：`https://goodwatch.app/mcp`（registry 声明为 `streamable-http`）。
- 适配器只通过 `ctx.mcp.call` 只读访问上游；不直接使用 HTTP，不写入，不依赖上游工具列表、历史会话或前一次搜索。

## 2. 业务对象与地址

对象读取是单对象读取，不预取关联对象、剧集表、推荐或流媒体信息。

| 对象 type | 业务含义 | 地址语法 | 示例 | 上游读取时类型转换 |
| --- | --- | --- | --- | --- |
| `movie` | 电影 | `goodwatch-e972fd20@movie=<tmdbId>` | `goodwatch-e972fd20@movie=550` | 传 `{ type: "movie", id: <tmdbId> }` |
| `tv-show` | 剧集 | `goodwatch-e972fd20@tv-show=<tmdbId>` | `goodwatch-e972fd20@tv-show=1396` | 平台 `tv-show` 转为上游代码使用的 `show`，传 `{ type: "show", id: <tmdbId> }` |

示例来源说明：材料中的 `api.explorer.card.ts` 注释给出了标题 key `1000000000550`（电影 550），`api.character-portraits.ts` 注释给出了 `?type=show&id=1396` 的例子，因此采用 `movie=550` 与 `tv-show=1396` 作为示例，不伪造额外 ID。

关于 `music-track`：registry 的 `objects` 列表出现了 `music-track`，但提供的站点代码、路由和业务语义均只围绕 movie/show；提供的材料中没有 `music-track` 的 MCP 工具 Schema、ID 格式或可验证示例。为遵守“只实现能查证的能力、不伪造 ID、不用空壳冒充数据”，本版本**未声明** `music-track` 对象。若后续拿到上游 `tools/list` 与输入输出 Schema，再补充对应对象与转换。

## 3. 搜索能力

- manifest：`provides: ["search"]`。
- 引擎身份：
  - `group = "gateway.search"`
  - `name = "goodwatch-e972fd20"`
  - `id = "gateway.search:goodwatch-e972fd20"`，与 `name` 严格一致。
  - manifest 的 `search_engines[0].id` 与导出的 `engine.id` 一致。
- 业务输入：
  - `query`：字符串查询词，会压缩空白。
  - `options.recallLimit`：召回上限，适配器限制在 1–50，缺省 10。
  - `options.signal`：取消信号，经 `ctx.mcp.call` 第三个参数透传。
- 业务输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`；每个候选是一行 `text`，`ref` 为可解析的 `goodwatch-e972fd20@movie=<id>` 或 `goodwatch-e972fd20@tv-show=<id>`。
  - 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 上游工具：网关源键 `goodwatch_search_titles`，上游工具 `search_titles`，参数 `{ query }`。
- 中间转换：
  - 读取 MCP 结果的 `structuredContent`；没有时尝试解析 `content[].text` 中的 JSON。
  - 从 `results/titles/items/hits/matches/records/data` 等常见列表字段定位结果数组。
  - 类型别名为 `movie/film` 和 `show/tv/tv-show/tv_show/tvshow`；候选类型不在 movie/tv-show 内时跳过（如人物结果）。
  - 兼容 `tmdbId`、`tmdb_id`、`id`、`titleId`、`key` 等 ID 字段；若数字是 GoodWatch 的标题 key（`1e12 + tmdbId` / `2e12 + tmdbId`），还原为 movie/tv-show 和 TMDB ID。
  - 依据标题、年份、类型、简介生成单行候选文本；按 ref 去重后按 `recallLimit` 截断。搜索阶段不额外调用详情工具。
- 空查询返回成功空列表；上游/解析失败返回上述失败结构。

## 4. 对象读取

- 业务输入：
  - 地址后缀：`movie=<数字>` 或 `tv-show=<数字>`。
  - 选项：`signal`（透传取消信号）。
- 业务输出：
  - 成功：`{ type: "movie" | "tv-show", data }`，`data` 为上游返回的原始对象（必要时解包 `data/result/title/item/media/movie/show` 等常见外层）。
  - 非法地址：抛出 `OBJECT_INVALID_REF`。
  - 未找到：抛出 `OBJECT_NOT_FOUND`。
  - 上游提示未授权/需要登录：抛出 `OBJECT_AUTH_REQUIRED`。
- 上游工具：网关源键 `goodwatch_get_title`，上游工具 `get_title`，参数 `{ type, id }`；`tv-show` 在调用前转换为 `show`。
- 响应校验：上游 `isError` 或错误字段视为失败；空响应、空对象、无法解析的文本不会当对象返回。
- 当前不生成 `links`：材料中没有可证实的详情响应字段结构，因而不猜测关联对象地址，也不预取 cast、推荐、分集或流媒体信息。

## 5. 上游工具与网关绑定

| 网关源键 | 上游原生工具（待实测确认） | 调用参数 | 用途 |
| --- | --- | --- | --- |
| `goodwatch_search_titles` | `search_titles` | `{ query }` | 搜索候选 |
| `goodwatch_get_title` | `get_title` | `{ type, id }` | 按 movie/show + TMDB ID 读取对象 |

两个源均为 `adapter_only: true`，远端 `http` 传输，地址 `https://goodwatch.app/mcp`，超时 30 秒。`extensions.goodwatch-e972fd20.mcp_sources` 严格使用 manifest 的 adapterId 并只引用上述两个源。

## 6. 部署

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按平台扩展包方式部署；`index.mjs` 为单文件 ESM，无第三方依赖，也不需要构建。
- 上游是远端 MCP，不需要 `npx` 启动本地进程；网关直接以 HTTP 连接 `https://goodwatch.app/mcp`。
- 搜索与解析全部在 `index.mjs` 完成，跨对象组合、筛选、分析、导出由 Agent 在 Python 中完成。

## 7. 凭据要求

- 上游站点源码中存在 `.well-known/oauth-protected-resource`、`.well-known/oauth-authorization-server`、`auth.mcp.consent` 等 OAuth 相关路由，说明 MCP 可能要求 GoodWatch 账号授权后才能调用；材料未提供无凭据访问成功的证明。
- `gateway.yaml` 因此以 `Authorization: "env:GOODWATCH_MCP_TOKEN"` 预留 Bearer 令牌注入，仓库中不含任何实际凭据。部署时需设置环境变量 `GOODWATCH_MCP_TOKEN`，值为形如 `Bearer <access_token>` 的有效 OAuth 访问令牌；令牌过期后需要由部署侧刷新或重新注入。
- 如果实际部署确认公开搜索与详情读取可匿名访问，可删除两个 source 的 `headers`；如果网关自身已实现 OAuth 流程，则改用平台 OAuth 注入，不要重复设置静态头。

## 8. 未实测情况与修正点

本包未对线上 MCP 实际发起调用，以下均需要在真实环境中核对：

1. **工具名与参数名未实测**：`search_titles`、`get_title` 以及参数 `{ query }`、`{ type, id }` 是从仓库中 `title`/`show` 等术语和公开路由推断的最小接口，不是已拉取的 `tools/list` 结果。若实际工具名不同，只需改 `gateway.yaml` 的 `tool` 字段；若参数名不同，再调整 `index.mjs` 中 `SEARCH_TOOL`/`GET_TOOL` 对应调用参数。
2. **响应结构未实测**：实现假定 upstream 返回 MCP `structuredContent` 或 JSON 文本；若上游只返回 Markdown/自然语言文本，搜索将无法生成可靠引用并会返回失败，需要按真实 Schema 增加解析。
3. **授权情况未实测**：无法确认公开读取是否无需令牌，也未验证 `GOODWATCH_MCP_TOKEN` 的获取与刷新流程。
4. **示例未实测**：`movie=550`、`tv-show=1396` 来自材料中的代码注释示例，未实际请求验证其当前可读。
5. **music-track 未实现**：如前述，缺少可证实的上游 Schema 与示例，未臆造对象或 ID。
6. **分页/集合**：当前搜索工具只返回一页候选的截断结果；材料未提供上游搜索分页游标，故未生成 `links.next`。若真实工具支持游标，可按其 Schema 增加分页链接，但不应预取下一页。
