# Relaycade 适配器（relaycade-cac670ba）

把 Relaycade 的公开游戏榜单、单款游戏读取和创作者审核状态读取封装为 ASG 业务对象。上游是远程 MCP 服务 `https://relaycade.com/mcp`，本适配器只通过 `ctx.mcp.call` 调用三个只读工具，不提交游戏、不投票、不改价格。

## 业务能力

### 搜索

- 提供者：`gateway.search:relaycade-cac670ba`。
- 输入：查询词 `query`；可选 `recallLimit`（默认 20，最大 50）。
- 行为：依次读取 `week`、`all`、`new` 三个公开榜单，在标题、名称、简介、类型、作者等可查证字段中做不区分大小写的包含匹配，按游戏 id 去重。
- 输出：`results: [{ ref, text }]`，`ref` 可直接交给 `resolve`；`text` 已压成单行。查询词为空时返回空结果。
- 上游工具：`get_charts`。
- 限制：这是对公开榜单的本地筛选，不是上游全文搜索；榜外游戏不会被搜到。

### 对象 `game`（单对象）

- 地址：
  - `relaycade-cac670ba@game=<游戏 id>`
  - `relaycade-cac670ba@game=<week|all|new>:<名次>`，例如 `game=week:1`。名次由调用者明确给出，适配器只用它定位对应榜单条目，不擅自选取首项。
- 输出：`{ type: "game", data }`，`data` 为上游 `get_game` 返回的游戏对象。名次定位最终仍调用 `get_game`，不把榜单条目当作游戏详情。
- 上游工具：`get_charts`（仅名次定位时）、`get_game`。
- 必要转换：从榜单条目提取 `id`／`game_id`／`gameId`；纯数字 id 转为数字后传给 `get_game`；剥离可能的 `game`、`item`、`data`、`result` 包装，并校验结果含游戏字段。

### 对象 `group`（集合）

- 地址：`relaycade-cac670ba@group=week`、`group=all`、`group=new`。
- 输出：`{ type: "group", data: { sort, items: [{ ref, text }] } }`，每个 `ref` 指向一款 `game`，`text` 为名次和标题（若上游提供）。
- 上游工具：`get_charts`，参数 `sort` 取 `week`、`all`、`new`。
- 转换：从 `games`、`items`、`entries`、`chart`、`results`、`data` 等包装中取出榜单条目数组；只保留能提取到游戏 id 的条目，避免生成不可解析引用。上游未说明榜单分页字段，因此不生成 `links.next`／`prev`。

### 对象 `review`（单对象，需凭据）

- 地址：`relaycade-cac670ba@review=all`。
- 输出：`{ type: "review", data }`。若上游返回数组，规范为 `{ reviews: [...] }`；若返回包装对象，则取出 `reviews`、`games`、`items`、`entries`、`statuses`、`review`、`data`、`result` 等内层数据。
- 上游工具：`check_review_status`，无参数调用，读取 token 所属创作者自己的游戏审核状态。
- 凭据：此工具绑定使用 `Authorization: env:RELAYCADE_TOKEN`；token 在 `https://relaycade.com/me/account` 创建。缺失、失效或无权时，上游错误会被识别并抛出 `OBJECT_AUTH_REQUIRED`（其余工具错误为 `OBJECT_UPSTREAM_ERROR`）。
- 只有聚合地址，不编造单条审核的内部 id，也不提供跨创作者的审核查询。

## 部署

把 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录，并在网关环境中按需设置：

```sh
export RELAYCADE_TOKEN='rca_你的创作者令牌'
```

公开的 `get_charts`、`get_game` 绑定不带 Authorization 头，未设置 token 也可读取；只有 `check_review_status` 绑定引用该环境变量。适配器使用网关的远程 Streamable HTTP 传输，无需 `npx`、本地进程或额外 npm 依赖。`index.mjs` 仅使用标准 JavaScript ESM，入口导出 `resolve` 与 `engine`。

## 证据、假设与未实测

- 上游工具名、鉴权方式和只读性质来自仓库 README 的工具表与连接说明。
- `get_charts` 的 `sort` 参数及 `week`／`all`／`new` 取值来自同一 README 中公开的 REST 参数说明；本次材料未包含 MCP 工具的完整输入输出 Schema，因此这是待验证的接口假设。
- `get_game` 的 id 参数名取自“按 id 查看一款游戏”的说明；`check_review_status` 按无参数读取本人全部游戏处理。
- 响应可能使用 `structuredContent` 或 JSON 文本；已做常见包装兼容，但榜单分页、审核记录字段名没有材料佐证，故未据此生成翻页链接或单条审核地址。
- 未在真实 Relaycade 服务上实测，也没有实际 token；`game=week:1` 等示例与 `review=all` 的可读性分别取决于对应榜单非空、token 有效且账号下存在游戏。
- 未实现提交、改价、登录 OAuth、投票或写操作；未声明不存在的上游搜索工具。
