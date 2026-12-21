# AnalyticsTrend 单源适配器

适配器 ID：`analyticstrend-d0359134`。本包只读访问 AnalyticsTrend 的 MCP 服务，对外提供产品搜索、产品项目读取、项目趋势概览读取和具名事件读取，不代理写入工具。

## 业务输入

### 搜索
调用导出的搜索运行时 `gateway.search:analyticstrend-d0359134`。

- 输入：`query`，必填；用于匹配项目 ID、项目名称、项目类型及项目描述中的文字，多个词按“同时包含”匹配。
- 输入：`options.recallLimit`，可选；最多返回 50 个候选，未给或无效时默认 10 个。
- 行为：仅查询当前令牌可见的项目列表，返回 `product` 类型候选。搜索不会自动选定项目，也不会读取候选的详情或趋势。

### 对象读取
地址均由 `resolve(address, options, ctx)` 处理，不带适配器前缀：

- `product=<项目ID或唯一项目名>`：读取一个产品项目。先定位项目；若选择符不是项目 ID，则只在项目名完全相等且唯一时命中，否则报 `OBJECT_NOT_FOUND` 或 `OBJECT_AMBIGUOUS`，不会把近似名称的第一项当成目标。
- `trend=<项目ID或唯一项目名>`：读取该项目的概览与时间趋势，包含上游返回的默认范围、访客序列、总量、事件、国家、设备、访问指标及导入数据说明等字段。
- `event=<项目ID或唯一项目名>:<事件名>`：事件名需按 URL 组件编码；适配器读取当前项目的事件排行，只返回名称完全相等的事件。当前返回结果中没有该名称时抛 `OBJECT_NOT_FOUND`。事件对象包含所属项目的 ID 和名称、上游事件行以及事件名。

## 业务输出

- `resolve` 成功时返回 `{type, data, links}`。
  - `data` 保留上游工具返回的业务数据；事件对象会补充所属项目和规范化事件名。
  - `links` 只声明关联对象的地址，不预取关联数据。
  - `product` 链接到 `trend`。
  - `trend` 链接到 `product`。
  - `event` 链接到 `product` 和 `trend`。
- `resolve` 失败时抛错。可识别错误码包括：
  - `OBJECT_INVALID_REF`：地址格式或编码无效。
  - `OBJECT_NOT_FOUND`：项目或指定事件不存在于当前可读结果。
  - `OBJECT_AUTH_REQUIRED`：令牌缺失、失效或无权限。
  - `OBJECT_AMBIGUOUS`：项目名对应多个项目，必须改用项目 ID。
  - `OBJECT_UPSTREAM`：其他上游读取失败。
- 搜索成功返回 `{ok:true, latencyMs, results:[{ref,text}]}`；失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。每个候选只含一行 `ref` 和单行说明文本。

## 上游工具与转换

| 业务能力 | 上游 MCP 工具 | 必要转换 |
| --- | --- | --- |
| 搜索产品候选 | `list_projects` | 读取项目数组，按查询词过滤，生成 `product` 引用和单行文本。 |
| 读取项目 | `list_projects`、`describe_project` | 将项目 ID 或唯一项目名解析为项目 ID，再调用 `describe_project`。 |
| 读取趋势概览 | `list_projects`、`get_overview` | 解析目标项目 ID，再读取默认概览；将项目作为关联 `product`。 |
| 读取事件 | `list_projects`、`get_top_events` | 解析目标项目 ID 和 URL 编码事件名，在事件排行中按名称精确匹配。 |

适配器只在 `index.mjs` 中完成标识解析、参数组装、响应解析和关联地址生成。跨项目比较、时间范围筛选、事件汇总、图表或导出由调用方基于返回数据自行完成，本适配器不把这些组合逻辑伪装成上游单项能力。

## 部署

将四个文件作为同一个扩展包部署。网关配置位于 `gateway.yaml`：

- `search.sources` 为每个上游原生工具分别建立一个私有 `adapter_only` 实例。
- 上游地址为 `https://analyticstrend.com/mcp`，使用 HTTP MCP 传输。
- 四个实例全部列入 `extensions.analyticstrend-d0359134.mcp_sources`。
- 每个调用超时为 30 秒。

## 凭据要求

上游 `/mcp` 要求 `Authorization: Bearer at_pat_…` 形式的访问令牌，令牌由 AnalyticsTrend 账户生成并应具备只读权限。部署时设置环境变量：

```text
ANALYTICSTREND_AUTHORIZATION=Bearer at_pat_…
```

变量值必须包含 `Bearer ` 前缀；不要把令牌写入仓库、README 或配置明文。上游按令牌限制约每分钟 60 次 MCP 调用，并可能返回 401 或 429。由于本网关的 HTTP 传输只配置静态请求头，未在网关内实现交互式 OAuth 登录；需要先取得可由环境变量提供的访问令牌。

## 未实测说明

本包编写时没有可用的 AnalyticsTrend 访问令牌，因此未对真实远端执行搜索、项目读取、概览读取或事件读取，也未验证账户内具体项目名和事件名。`asg-extension.json` 中的示例采用上游项目名 `AnalyticsTrend` 和事件名 `page_view` 展示地址格式；实际可读性取决于令牌可见数据，示例不存在时会得到 `OBJECT_NOT_FOUND`。应先搜索取得真实项目 ID，再按返回的引用读取。上游响应若为纯文本而非 JSON，项目与事件解析可能无法识别并报 `OBJECT_UPSTREAM`。
