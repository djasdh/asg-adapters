# twitter-scraper-x-tweets-x-posts-pro-9eebbdd0

## 1. 适配器范围

- 适配器 ID：`twitter-scraper-x-tweets-x-posts-pro-9eebbdd0`。
- 平台身份：`twitter`、`apify`；适配器身份与平台身份分开。
- 业务对象：`post`、`profile`、`user`、`follower`。
- 业务能力：一个帖子搜索能力，以及按已知引用直接读取对象或一页关注关系集合。
- 不提供：账号密码登录、写入操作、私密账号内容、跨对象筛选/导出/分析；这些由 Agent 在取得对象后自行决定。
- 版本：清单 `api_version: 2`、适配器版本 `0.1.0`。

## 2. 上游绑定

上游是 Apify 托管的 Scweet MCP 服务：

- 远程地址：`https://mcp.apify.com/?tools=altimis/scweet`。
- `gateway.yaml` 中的源别名：`scweet_x_actor`。
- 上游原生工具：`altimis--scweet`。
- 传输：HTTP MCP。
- 超时：`180000` 毫秒。
- 认证头占位：`env:APIFY_MCP_AUTHORIZATION`，其值应为 `Bearer <APIFY_TOKEN>`；不要提交实际令牌。

说明：材料给出的 MCP 地址为 `https://mcp.apify.com/?tools=altimis/scweet`，未附完整 `tools/list` 输出。`altimis--scweet` 是按 Apify MCP 托管 Actor 工具的命名约定绑定；部署前应以实际 MCP 工具列表核对，若名称不同，只需改 `gateway.yaml` 的 `tool`，`index.mjs` 中的源别名不变。

## 3. 业务输入、输出与中间转换

### 3.1 搜索能力

- 入口：`engine.runtime.search(query, options, ctx)`。
- 输入：
  - `query`：业务搜索词，必填，空值报错。
  - `options.recallLimit`：期望候选数；缺省 10，范围 1 到 20。
- 输出：成功返回 `{ok:true, latencyMs, results}`；每项为 `{ref, text}`，`ref` 为 `post=<tweet_id>`，`text` 为单行作者、正文和链接摘要，避免换行拆成多个候选。失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。
- 上游调用：`scrape:"tweets"`、`search_terms:[query]`、`search_sort:"Latest"`、`max_items`。
- 中间转换：从上游 MCP 结果的 `structuredContent` 或文本 JSON 中取出行；按 `tweet_id` 验证帖子；只返回候选引用和单行摘要，不预取作者资料或帖子详情。

### 3.2 `post=<tweet_id>`

- 业务输入：`tweet_id`，数字字符串，1 到 20 位。
- 上游调用：`scrape:"tweets"`、`urls:["https://x.com/i/status/<tweet_id>"]`、`max_items:1`。
- 输出：`type:"post"`，数据为规范化后的帖子记录，保留 `tweet_id`、正文、时间、作者摘要、互动计数、媒体、标签、提及、链接、回复/引用/转推字段及上游 `raw`。
- 中间转换：只接受与请求 ID 完全相同的上游行；找不到抛出 `OBJECT_NOT_FOUND`；`links.author` 指向 `profile=<作者 handle>`，不预取作者资料。

### 3.3 `profile=<handle>`

- 业务输入：X 账号 handle，`^[A-Za-z0-9_]{1,15}$`。
- 上游调用：`scrape:"user_info"`、`urls:["https://x.com/<handle>"]`、`max_items:1`。
- 输出：`type:"profile"`，数据为完整账号资料快照，字段包括用户 ID、用户名、显示名、简介、计数、验证状态、头像/横幅、置顶帖子 ID、简介链接及 `raw`。
- 中间转换：只接受用户名大小写不敏感匹配请求 handle 的上游行；不把近似结果或首项当目标；找不到抛出 `OBJECT_NOT_FOUND`。
- 关联链接：`links.followers` 指向 `follower=<handle>/followers`，`links.following` 指向 `follower=<handle>/following`，`links.user` 指向 `user=<handle>`，均不预取。

### 3.4 `user=<handle>`

- 业务输入：X 账号 handle，格式同上。
- 上游调用：同 `profile`，读取账号资料。
- 输出：`type:"user"`，只返回账号身份摘要：用户 ID、用户名、显示名、简介、头像、验证状态、身份验证状态、是否受保护。
- 中间转换：从完整账号记录中裁剪出身份摘要；不返回计数和 `raw` 等资料详情。
- 关联链接：`links.profile` 指向 `profile=<handle>`，不预取。

### 3.5 `follower=<handle>/<followers|following>`

- 业务输入：目标 handle 加关系类型，`followers` 或 `following`。示例：`follower=NASA/followers`。
- 上游调用：
  - `followers`：`scrape:"followers"`、`urls:["https://x.com/<handle>"]`、`max_items:50`。
  - `following`：`scrape:"following"`、`urls:["https://x.com/<handle>"]`、`max_items:50`。
- 输出：`type:"follower"`，数据为 `{target, kind, items}`；`items` 是 `{ref:"user=<username>", text}` 引用数组，可继续按 `user` 对象直接读取。
- 中间转换：逐行规范化上游用户记录；每行必须有有效 `username`；`links.target` 指向 `profile=<handle>`。
- 分页说明：材料未给出托管 Actor 的游标输入/输出字段，适配器不伪造 `next` 链接；每次返回上游首 50 条。需要更大范围时由 Agent 决定后续策略，不能假设存在未公开的翻页参数。

## 4. 错误处理与引用规则

- 引用格式错误：抛出 `OBJECT_INVALID_REF`。
- 数字 ID、handle 或关系类型不匹配：抛出 `OBJECT_INVALID_REF`。
- 上游明确找不到对象：抛出 `OBJECT_NOT_FOUND`。
- 上游 MCP 报认证、登录、令牌、401、403 类错误，或传输异常命中认证特征：抛出 `OBJECT_AUTH_REQUIRED`。
- 其他上游错误或响应缺少有效数据：抛出 `UPSTREAM_ERROR` / `UPSTREAM_BAD_RESPONSE`。
- 搜索能力把错误收敛为 `{ok:false,...}`，不把上游错误当候选；单条无法解析的候选不会被包装成对象，若整页非空却没有任何有效候选则报错。
- 所有返回给业务的引用都必须能被 `resolve` 直接读取；未实现的集合或链接不生成。

## 5. 部署

1. 使用支持 V2 清单和 `provides:["search"]` 的 ASG 0.6.2 环境。
2. 将本扩展包四个文件按清单、入口、网关片段和说明部署。
3. 确认 `gateway.yaml` 的 `extensions` 键严格等于清单 ID `twitter-scraper-x-tweets-x-posts-pro-9eebbdd0`，`mcp_sources` 只包含 `scweet_x_actor`。
4. 网关需要能访问 `https://mcp.apify.com/?tools=altimis/scweet`。
5. 建议先做一次 MCP `tools/list` 核对，确认原生工具名确为 `altimis--scweet`，并核对托管 Actor 输入 schema 是否接受：
   - `scrape: "tweets"`、`search_terms`、`search_sort`、`max_items`；
   - `urls`；
   - `scrape: "user_info"`、`scrape: "followers"`、`scrape: "following"`。

## 6. 凭据要求

- 这是 Apify 托管服务，不是无凭据的本地抓取器。材料没有给出可匿名成功读取的公开凭据无关示例。
- 上游需要 Apify 账号并授权访问 `altimis/scweet` Actor；按材料说明，可用 Apify 免费试用/按结果计费，但具体额度与价格以 Apify 页面为准。
- 若部署环境支持远程 MCP 的浏览器 OAuth，可按材料所述完成登录授权；无头部署通过环境变量 `APIFY_MCP_AUTHORIZATION` 提供请求头，值为 `Bearer <APIFY_TOKEN>`。该变量不得写入仓库、日志或输出。
- 上游执行可能产生 Apify Actor 运行费用；搜索默认限制为 20 条，关注列表读取固定首 50 条，避免无意扩大运行量。

## 7. 未实测情况与限制

- 本次交付未连接真实 Apify MCP，也没有实际令牌，因此没有做在线端到端读取。
- 材料未提供 MCP `tools/list` 和 Actor 完整 input schema。`altimis--scweet` 工具名及 `user_info` 模式需在部署前核对；若实际工具名或模式不同，只需调整 `gateway.yaml` 的工具名及 `index.mjs` 中对应输入字段，不应把近似响应当成目标对象。
- 上游返回可能是 `structuredContent`，也可能是文本 JSON；入口对两种形式做宽松解析，但若上游返回非 JSON 文本会报错。
- 依赖材料所述的 Scweet 公开字段形状；未知上游字段不会猜测补齐，只有上游实际返回的字段才进入结果。
- 关注关系材料未提供游标分页字段，故当前只返回一页，不提供 `links.next`/`links.prev`。
- 未实现用户搜索、趋势、回复列表、转推者列表、媒体专用列表或保存/导出；这些不属于本扩展包声明的业务对象和搜索能力。
