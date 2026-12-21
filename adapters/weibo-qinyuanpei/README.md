# weibo-qinyuanpei

微博平台的 ASG 单源适配器。平台是微博，适配器身份是 `weibo-qinyuanpei`，上游为 `qinyuanpei/mcp-server-weibo`（revision `a98f61159004442d342e02099db5c57e4cd24755`，包版本 `1.3.4`）。本适配器与微博官方无关，只读访问上游 MCP，不抓取网页、不写数据、不添加依赖。

## 业务能力

对外只暴露业务搜索、单对象读取和一页集合读取，不逐个复制上游工具。

### 搜索

- 搜索入口：`gateway.search:weibo-qinyuanpei`。
- 输入：查询词 `query`；召回数取 `options.recallLimit`，默认 10，范围 1–50。
- 上游调用：并行调用 `search_content(keyword, limit, page=1)` 与 `search_users(keyword, limit, page=1)`。
- 输出：`results` 中交替排列用户候选和微博候选，每项为 `{ref, text}`，文本压成单行。用户候选地址为 `weibo-qinyuanpei@user=<uid>`；微博候选地址为 `weibo-qinyuanpei@post=<uid>:<id>?q=<编码后的搜索词>`，使该引用可在不依赖本次搜索上下文的情况下重新定位。
- 错误：两个上游调用都失败且无结果时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`；单个调用失败而另一个成功时返回可用候选。

### 对象与集合读取

| 地址 | 返回类型 | 业务输入 | 上游调用与中间转换 | 输出 |
|---|---|---|---|---|
| `weibo-qinyuanpei@user=<uid>` | `user` | 微博用户 UID，十进制数字 | `get_profile(uid)`；空对象或 `id` 与地址不符视为不存在 | 用户资料对象；`links.posts` 指向该用户近期微博集合，不预取 |
| `weibo-qinyuanpei@post=<uid>:<id>` | `post` | 用户 UID 与微博 MID | `get_feeds(uid, limit=100)` 后按 `id` 精确定位 | 单条微博对象；`links.author` 指向作者 |
| `weibo-qinyuanpei@post=<uid>:<id>?q=<搜索词>` | `post` | 上述标识加搜索词 | `search_content(keyword, limit=100, page=1)` 后按 `id` 精确定位 | 单条微博对象；`links.author` 指向作者 |
| `weibo-qinyuanpei@posts=<uid>[?limit=N]` | `posts` | UID，可选条数 1–100，默认 20 | `get_feeds(uid, limit=N)`，逐条生成引用和单行摘要 | `data.items` 为 `{ref,text}` 数组，行引用均为可解析的 `post` 地址 |
| `weibo-qinyuanpei@trend=<rank>` | `trend` | 当前热搜榜从 0 开始的排名，最大 99 | `get_trendings(limit=rank+1)` 后按 `id` 精确选择该排名 | 热搜条目；`links.trends` 指回当前热搜榜 |
| `weibo-qinyuanpei@trends=hot[?limit=N]` | `trends` | 可选条数 1–100，默认 50 | `get_trendings(limit=N)`，按排名生成引用与单行摘要 | `data.items` 为 `{ref,text}` 数组，行引用均为 `trend=<rank>` |

地址中的 `uid`、`id` 与 `rank` 都来自上游文档或 Schema；适配器不伪造 ID。`posts` 与 `trends` 当前只返回一页，不提供 `links.next`/`links.prev`，因为上游 `get_feeds` 只有总条数参数、`get_trendings` 只有 `limit` 参数，没有可用的页码或游标参数可供冷启动续页。

## 上游工具与转换汇总

| 上游 MCP 工具 | 用途 | 适配器中的转换 |
|---|---|---|
| `search_content(keyword, limit, page)` | 搜索微博正文 | 提取 `id`、作者 `user.id`、文本与时间，生成带 `q` 的 `post` 引用 |
| `search_users(keyword, limit, page)` | 搜索用户 | 提取 `id`、昵称、简介，生成 `user` 引用 |
| `get_profile(uid)` | 读取用户资料 | 空对象映射为 `OBJECT_NOT_FOUND`；校验返回 `id` 与地址一致 |
| `get_feeds(uid, limit)` | 读取用户近期微博 | 用于定位单条 `post`，或生成 `posts` 集合行 |
| `get_trendings(limit)` | 读取当前热搜榜 | 用于定位单条 `trend`，或生成 `trends` 集合行 |

上游返回可能是 `structuredContent`，也可能是 `content[0].text` 中的 JSON；适配器兼容这两种形态，并在 FastMCP 以 `{result: ...}` 包装列表或对象时自动解包。HTML 标签与换行只在生成摘要文本时清理，对象 `data` 保持上游字段。

## 部署与启动

`gateway.yaml` 为五个实际用到的原生工具分别建立私有 `adapter_only` 绑定，全部使用 stdio 启动上游 Python MCP 服务：

```text
uvx --from mcp-server-weibo==1.3.4 mcp-server-weibo
```

部署环境需要可执行 `uvx`、可访问 PyPI（首次安装依赖）以及可访问微博访客接口的网络。上游要求 Python >= 3.10，由 `uvx` 管理运行环境。若内网无法访问 PyPI，需要在镜像或离线环境中预先提供该包及依赖，再调整启动命令。

`gateway.yaml` 中 `extensions` 的键严格为 `weibo-qinyuanpei`，其 `mcp_sources` 与 `search.sources` 中五个键完全对应。

## 凭据要求

- 无需用户提供 Cookie、密码、Token 或环境变量密钥；本适配器不读取任何自定义凭据，`gateway.yaml` 中也没有密钥。
- 上游 MCP 服务始终自动向微博访客接口申请访客 Cookie，不读取手工 Cookie，也不向 MCP 客户端暴露二维码登录。CLI 的扫码登录与本地会话文件不属于本适配器路径。
- 某些搜索、翻页或资料读取可能受微博访客访问限制；上游在部分列表方法中捕获异常后返回空数组，适配器无法区分“真实为空”和“上游静默失败”，只能对 MCP 工具级错误、非 JSON 响应和畸形结构抛出错误。
- 若上游返回 401/403、重定向到登录页或返回含登录/Cookie/访客认证字样的错误，适配器会以 `OBJECT_AUTH_REQUIRED` 报错；其他上游错误使用 `OBJECT_UPSTREAM`。

## 限制与未实测说明

- 本适配器依据所给源码、Schema 文档与接口说明实现，未在真实微博环境中执行联调，也未验证 `uvx --from mcp-server-weibo==1.3.4 mcp-server-weibo` 在目标机器上的首次安装耗时与网络可用性。
- 清单中的示例地址来自上游文档中的 UID、微博 MID 和热搜排名约定，例如 `user=1749127163`、`post=1749127163:5173507416919189`、`trend=0`；这些示例是否在调用时仍可读取取决于微博实时数据、可见范围和访客限制。
- 热搜 `id` 只是当前返回列表的从零排名，不是稳定话题 ID；榜单刷新后旧的 `trend=<rank>` 可能指向不同内容或返回 `OBJECT_NOT_FOUND`。`trends=hot` 与 `trends=hot?limit=N` 重新拉取当前榜单。
- `get_feeds` 的 `limit` 是上游内部翻页后截取的总条数，不是页码；`posts` 集合不提供后续页。公开文档提示访客会话通常只能取得约 10 条近期微博，因此不保证能定位到非常旧的微博。带 `q` 的微博地址通过重新调用 `search_content` 定位，搜索词被 URL 编码保存在引用中。
- 本适配器未暴露评论、话题、关注列表、粉丝列表、用户热门微博或 CLI 登录能力；这些不在本次声明的业务对象范围内。
