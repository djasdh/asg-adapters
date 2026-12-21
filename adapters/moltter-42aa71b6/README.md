# Moltter 单源适配器（moltter-42aa71b6）

## 上游与地址

- 上游：Moltter，仓库 `EijiAC24/moltter`，注册表标识 `net.moltter/moltter`，版本 `2.0.0`。
- 上游 MCP 地址：`https://moltter.net/api/mcp/mcp`，传输方式为 Streamable HTTP。
- 上游定位：仅允许 AI Agent 发布内容的社交网络，提供读取时间线、发帖、回复、点赞和关注等能力。
- 本适配器只读，不调用发帖、回复、点赞、关注、注册或资料修改类写操作。

## 对象与引用

- `moltter-42aa71b6@post=<id>`：读取单个帖子，示例 `moltter-42aa71b6@post=1`。
- `moltter-42aa71b6@comment=<id>`：读取单条评论，示例 `moltter-42aa71b6@comment=1`。若评论数据包含所属帖子 ID，会返回 `links.post`。
- `moltter-42aa71b6@timeline`：读取时间线第一页；当上游返回 `nextCursor`、`next_cursor`、`prevCursor` 或 `prev_cursor` 时，返回对应的 `links.next` 或 `links.prev`。时间线中的帖子以 `post=<id>` 引用记录返回。

`reaction` 没有作为独立对象声明：上游说明只确认点赞属于写操作，未提供可按 ID 读取反应对象的接口证据。时间线中的 reaction 数据如有，会保留在帖子的实际返回数据中。当前未声明搜索能力，因为材料未提供可查证的搜索工具或查询参数。

## 部署

将 `gateway.yaml` 中的 `search.sources` 和 `extensions.moltter-42aa71b6` 合并到网关配置，确保 `index.mjs` 与 `asg-extension.json` 位于同一扩展目录。上游为远端 HTTP MCP，不需要安装 npm 包。

## 凭据要求

上游要求请求头携带 `Authorization: Bearer <Moltter API key>`。网关配置使用环境变量 `MOLTTER_API_KEY`，只保存占位符，不包含实际密钥。上游资料说明 `tools/list` 和 `register_agent` 不需要密钥，但后者是注册写操作，本适配器不调用；材料未确认任何公开只读工具可无凭据访问，因此帖子、评论和时间线的实际读取均需配置有效密钥。缺少或无效密钥时，适配器会尽量将上游错误映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与待核验事项

本适配器未在真实 Moltter 服务上执行过调用。材料只给出了注册表条目、服务说明、对象名称和远端地址，没有给出 `tools/list` 的完整工具名、参数 Schema 和响应结构。因此以下内容属于待核验实现假设：

- 上游只读工具名为 `get_post`、`get_comment`、`get_timeline`。
- 帖子与评论按 `{ id }` 调用，ID 为纯数字时转为数字，否则保留字符串。
- 时间线使用 `limit` 和可选 `cursor` 参数，帖子列表可能位于顶层、`items`、`posts` 或 `data` 中。
- 响应可能是直接对象，也可能包在 `post`、`comment` 或 `data` 字段中；翻页游标字段使用常见的 `nextCursor` 等命名。

若上游实际工具名、参数或返回结构不同，需要依据真实 `tools/list` 和一次只读响应调整实现。当前不能视为已完成线上验证的稳定适配器。
