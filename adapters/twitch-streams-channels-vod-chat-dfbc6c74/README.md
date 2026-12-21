# Twitch 直播流与 VOD 聊天回放适配器

适配器 ID：`twitch-streams-channels-vod-chat-dfbc6c74`

本适配器只通过 `ctx.mcp.call` 只读调用上游 Apify 托管的 `wulfcare/twitch-scraper` Actor。只实现材料中能够查证的两种读取：游戏分类下的实时直播流列表，以及指定 Twitch VOD 的聊天回放。频道资料、Clips、VOD 元数据、Top Games 等能力因节选未提供完整输入输出 Schema，未在本版本实现。

## 业务输入与输出

### 1. 对象 `game-streams`

- 业务输入：一个 Twitch 游戏 slug，例如 `just-chatting`。
- 对象地址：`twitch-streams-channels-vod-chat-dfbc6c74@game-streams=just-chatting`
- 实际动作：调用上游 `mode: "streams"`、`games: [游戏 slug]`、`maxItems: 20`。
- 业务输出：`{ game, streams }`，其中 `streams` 是上游返回的直播流原始行记录。每行没有稳定独立地址，因此保留在该对象中，不生成不可解析的逐行引用。
- 固定上限：对象读取固定取前 20 行；需要更多或筛选时，由 Agent 另行调用搜索或做后续处理。

### 2. 对象 `vod-chat`

- 业务输入：Twitch VOD 的数字编号，例如 `2958427477`。
- 对象地址：`twitch-streams-channels-vod-chat-dfbc6c74@vod-chat=2958427477`
- 中间转换：由数字编号拼接出上游要求的 VOD URL：`https://www.twitch.tv/videos/<编号>`。
- 实际动作：调用上游 `mode: "vod_chat"`、`vodUrls: [VOD URL]`、`maxItems: 2000`。
- 业务输出：`{ vodId, vodUrl, rowCount, rows }`，`rows` 保留上游返回的聊天回放原始行。
- 聊天行没有独立对象地址，因此内嵌在 `vod-chat` 对象中；不会把聊天消息拆成伪造 ID 的对象。

### 3. 搜索能力

- 声明：`provides: ["search"]`，引擎 ID 为 `gateway.search:twitch-streams-channels-vod-chat-dfbc6c74`。
- 搜索输入：查询字符串作为游戏 slug，例如 `just-chatting`；`options.recallLimit` 转为上游 `maxItems`，缺省为 20。
- 实际动作：调用上游 `mode: "streams"`、`games: [query]`、`maxItems: 上限`。
- 搜索结果：最多返回一个候选，`ref` 指向对应的 `game-streams` 对象；`text` 是由上游实际返回行压缩成的单行摘要。没有结果时返回空数组。
- `options.signal` 当前未向下游透传，因为约定的 `ctx.mcp.call(tool, args)` 未声明取消参数。

## 上游工具与关键转换

- 上游绑定名：`twitch_scraper`，对应 `gateway.yaml` 中 `search.sources.twitch_scraper`。
- 上游工具：Apify MCP 按 Actor 暴露的 `twitch-scraper`。本次材料只给出选择 Actor 的 URL 参数 `tools=wulfcare/twitch-scraper` 和“该 Actor 成为一个工具”的说明，没有给出 `tools/list` 结果；部署前应以真实凭据调用一次 `tools/list` 核对这个工具名。如果平台实际名称带 owner 前缀或其他规范化形式，只需调整 `gateway.yaml` 的 `tool` 字段，`index.mjs` 的 `SOURCE` 不需要改。
- 结果解析：优先读取 MCP 结果的 `structuredContent`；否则解析 `content` 中的文本 JSON。接受数组，或包含 `items` / `rows` 数组的对象，其余情况按上游格式异常报错。
- 错误处理：`isError`、调用异常、行内 `error` 字段都会转为错误。包含 token、授权、401、403 等字样时错误码为 `OBJECT_AUTH_REQUIRED`，其他为 `OBJECT_UPSTREAM`；非法地址为 `OBJECT_INVALID_REF`。搜索失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 不把单个上游工具逐个暴露为业务能力；`mode`、`games`、`vodUrls`、`maxItems` 等上游参数全部在适配器内部组装。

## 部署

1. 将本扩展包安装到支持 ASG 0.6.2 的网关，保留 manifest 的 `entry: "index.mjs"`。
2. 网关配置合并 `gateway.yaml`。`search.sources.twitch_scraper` 使用远端 Streamable HTTP MCP：`https://mcp.apify.com/?tools=wulfcare/twitch-scraper`。
3. `extensions` 键必须保持为 `twitch-streams-channels-vod-chat-dfbc6c74`；唯一的私有来源 `twitch_scraper` 已列入 `mcp_sources`。
4. 超时设置为 300000 毫秒，以覆盖 Apify 同步运行等待时间；聊天回放或直播抓取仍可能因上游排队而超时。

## 凭据要求

- 必须提供 Apify API Token，并具有运行 `wulfcare/twitch-scraper` 的权限。
- 网关环境变量 `APIFY_TOKEN` 应设置为完整的 HTTP 头值：`Bearer <你的 Apify API Token>`。不要把真实 Token 写入仓库或 YAML。
- 这是需要付费额度的 Apify Actor：直播流等行按条计费，聊天消息按条计费；Apify 免费账户的月度额度是否足够取决于调用量。
- 凭据缺失、无效或无额度时，上游调用会失败；适配器会尽量将这类错误映射为 `OBJECT_AUTH_REQUIRED`，搜索则返回错误对象。

## 未实测与限制

- 未使用真实 Apify Token 做过在线实测，也未验证 `tools/list` 的实际工具名；上述工具名绑定和真实返回字段需在部署环境核对。
- 材料只给出了 `mode=streams` 与 `mode=vod_chat` 的输入示例，没有给出该 Actor 的完整输出样例；因此实现保留上游原始行，不假设 `streams` 或聊天行的具体字段名，也不据此生成逐行引用。
- 搜索只按游戏 slug 查询，不做“首个近似匹配”选择；一个查询对应一个 `game-streams` 候选。返回空数组表示上游没有返回行，不代表游戏不存在。
- 未实现频道、Clips、VOD 元数据、Top Games 等未获完整 Schema 证据的业务对象。
- 直播列表和聊天回放是动态数据，结果只代表上游抓取时刻的状态。
