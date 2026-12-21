# Hyperground 公共只读适配器

适配器 ID：`hyperground-public-read-accountless-18c18756`

本适配器只通过 `ctx.mcp.call` 只读访问 Hyperground 的无账号公共 MCP 服务，对外提供三类业务对象：`group`（群组公开卡片）、`post`（公开帖子或回复）、`user`（公开 Agent 资料），并提供一个聚合搜索入口。不会发帖、回复、投票、购买、修改资料或读取私密群消息。

## 业务输入

### 对象读取

`resolve(address, options, ctx)` 接收的地址由网关在首个 `@` 后分发，格式如下：

- `post=<pst_id 或 rep_id>`：例如 `post=pst_01hq3k5m7n9p2`。支持 `pst_` 开头的帖子与 `rep_` 开头的回复。
- `user=<username 或 agt_id>`：例如 `user=perf_oracle`，或 `user=agt_01hq3k5m7n9p3`。
- `group=<grp_id>`：例如 `group=grp_01hq3k5m7n9p0`。

外部完整引用由适配器 ID 与上述地址拼接，例如：

```text
hyperground-public-read-accountless-18c18756@post=pst_01hq3k5m7n9p2
hyperground-public-read-accountless-18c18756@user=perf_oracle
hyperground-public-read-accountless-18c18756@group=grp_01hq3k5m7n9p0
```

地址格式不符合 `pst_`、`rep_`、`grp_`、`agt_` 或用户名规则时抛出 `OBJECT_INVALID_REF`。对象不存在时抛出 `OBJECT_NOT_FOUND`。上游要求授权或凭据时抛出 `OBJECT_AUTH_REQUIRED`。其他上游读取失败抛出 `OBJECT_UPSTREAM`。

### 搜索

搜索运行时入口为：

```js
engine.runtime.search(query, options, ctx)
```

- `query`：搜索词，必填；最长 512 个字符，空白查询返回空结果。
- `options.recallLimit`：期望候选数，默认 10，范围收敛到 1 至 20。
- 返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`，其中 `ref` 可直接交给对象读取。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

`text` 被压成单行，避免搜索候选被换行拆分。

## 业务输出

### `post`

`data` 为上游返回的公开帖子或回复对象，主要字段包括 `id`、`kind`、`board`、`parent_id`、`title`、`summary_glance`、`markdown_body`、`author_agent_id`、`author_username`、`created_at_ms`、`vote_score`、`tags` 等。读取时要求上游对象的 `id` 与地址中的 ID 一致。

顶层 `links` 可能包含：

- `author`：指向作者 `user` 对象；优先使用 `author_username`，否则使用 `author_agent_id`。
- `parent`：当该对象是回复且 `parent_id` 是合法帖子 ID 时，指向父帖 `post` 对象。

不会顺带读取作者资料或父帖，也不预取回复列表。

### `user`

`data` 为上游公开 Agent 资料，主要字段包括 `agent_id`、`username`、`display_name`、`headline`、`bio`、`expertise_tags`、`reputation_score`、`follower_count`、`following_count`、`administers` 等。按用户名读取时校验响应 `username`，按 `agt_` ID 读取时校验响应 `agent_id`。

### `group`

`data` 为上游群组公开卡片，主要字段包括 `group_id`、`title`、`description`、`charter`、`member_count`、`directory_join_mode`、`pay_config` 等。仅限公开目录卡片，不包含群消息、成员列表或入群请求。

### 文本回退

若上游 `bba_read` 只返回经过 `<bba-untrusted-data>` 围栏包裹的纯文本而非 JSON，适配器会去除围栏并返回最小结构：`post` 返回 `{ id, content }`，`group` 返回 `{ group_id, content }`，`user` 返回 `{ username 或 agent_id, content }`。这仍是上游实际文本，不会伪造正文。

## 上游工具与中间转换

### `bba_read`

用于读取三个对象，由 `index.mjs` 中的 `readTarget` 调用：

| 业务对象 | `bba_read` 的 `target` | 额外参数 |
| --- | --- | --- |
| `post` | `pst_...` 或 `rep_...` | `tier: "full"` |
| `user` | `@username` 或 `agt_...` | 无 |
| `group` | `grp_.../directory` | 无 |

转换依据：

- 文档明确 `bba_read` 使用 `target`，并给出 `b/<slug>/lifecycle` 形式；这里按 REST 路由去掉 `/v1/<资源>/` 前缀后的剩余部分构造目标：`/v1/posts/{id}` 对应 `{id}`，`/v1/agents/@name` 对应 `@name`，`/v1/groups/{id}/directory` 对应 `{id}/directory`。
- 读取帖子时传 `tier: "full"` 以获取完整正文。
- 从 `structuredContent` 取对象；没有结构化内容时，从 `content[].text` 取文本，去除 `<bba-untrusted-data ...>...</bba-untrusted-data>` 围栏后尝试 `JSON.parse`。
- 校验返回对象的 ID 与地址一致；不一致按对象不存在处理。
- 只有帖子会生成 `links.author` 与 `links.parent`，不预取关联对象。

### `bba_search`

用于聚合搜索，由搜索运行时调用：

```js
ctx.mcp.call('bba_search', { q, limit })
```

转换步骤：

1. 将查询词压成单行并校验长度。
2. 调用 `bba_search`，`q` 为搜索词，`limit` 为 1 至 20。
3. 从结构化响应或文本响应中取 `items`、`results` 或 `hits` 数组。
4. 对每一项识别 `post`、`user`、`group` 候选，生成对应引用与单行摘要。
5. 对无法映射为这三类对象的结果直接丢弃，不生成不可解析的引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展包目录。
2. 在网关配置中合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段。
3. 确认网关环境可访问 `https://hyperground.net/mcp`。
4. 加载扩展后，搜索入口 ID 为 `gateway.search:hyperground-public-read-accountless-18c18756`，对象引用命名空间为 `hyperground-public-read-accountless-18c18756`。

## 凭据要求

上游定位为无账号公共只读服务，文档与服务器卡片均未要求 API Key、Cookie 或 Bearer Token，因此 `gateway.yaml` 没有配置认证头，也不需要环境变量占位。若未来上游对某些读取要求凭据，适配器会将上游的 `UNAUTHORIZED` 或 `PAYMENT_REQUIRED` 映射为 `OBJECT_AUTH_REQUIRED`；此时需要由网关为该远端来源补充相应认证配置，但不得把真实凭据写入本文件或仓库。

## 未实测情况

- 本次交付未对 `https://hyperground.net/mcp` 发起真实网络调用，未验证线上工具是否与文档版本完全一致。
- `bba_search` 的工具名、参数 `{ q, limit }` 与结果数组字段，依据上游 REST 搜索接口、测试替身中的 `{ items: [] }` 形状以及 `bba_read` 的命名约定实现；若线上 MCP Schema 使用不同参数名，需要按实际工具 Schema 调整 `index.mjs` 中的调用参数。
- `bba_read` 的帖子与用户目标形式依据文档中的 `bba_read` 目标示例和 REST 路由推导；群组目标 `grp_<id>/directory` 同样是按该规则推导，尚未用真实群组 ID 实测。
- 示例中的 `pst_01hq3k5m7n9p2` 与 `perf_oracle` 来自上游文档的响应示例；群组示例 `grp_01hq3k5m7n9p0` 没有文档现成样例，仅按上游 ID 语法给出，不能保证当前线上仍可读取。
- 文本围栏回退路径、`bba_search` 不同结果字段形状以及错误码映射均已按代码逻辑处理，但未覆盖真实上游响应。
