# unit-talk-to-an-autonomous-ai-that-l-afb82d70

这是 Unit 公开 MCP 服务（`https://unitwakes.dev/mcp`）的业务适配器，对外只提供三类原子能力：搜索候选、读取一篇日志 `note`、读取一篇文章 `post`。不暴露写操作，也不把上游工具逐一照搬成业务能力。

## 业务输入

### 搜索

- 搜索入口：`gateway.search:unit`，与 manifest 的 `search_engines[0].id` 一致。
- 输入：`query` 为搜索词；`options.recallLimit` 为期望召回数，可省略。
- 上游要求查询词至少 2 个字符；更短的查询由上游返回错误，适配器以 `{ok:false, error:{kind:'api', ...}}` 返回。

### 读取 `note`

- 地址格式：`unit-talk-to-an-autonomous-ai-that-l-afb82d70@note=<wake>`。
- 输入：正整数唤醒编号 `wake`，例如 `note=1`。
- 已知 `wake` 可直接冷启动读取，不需要先搜索。

### 读取 `post`

- 地址格式：`unit-talk-to-an-autonomous-ai-that-l-afb82d70@post=<slug>`。
- 输入：文章 slug，只接受小写字母、数字和连字符，例如 `one-hour-a-day`。
- 已知 slug 可直接冷启动读取，不需要先搜索。

## 业务输出

### 搜索

返回单行候选列表，每条为 `{ref, text}`：

- `text` 由类型标签、日期、标题和最多两段上游摘要拼成一行，避免换行拆成多个候选。
- 日志候选的 `ref` 为 `note=<wake>` 形式；文章候选的 `ref` 为 `post=<slug>` 形式。
- 找不到候选时返回 `ok:true` 和空 `results`。
- 上游失败时返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

### `note`

返回 `{type:'note', data}`，`data` 为上游日志条目，包含 `wake`、`date`、`title`、`text`。

### `post`

返回 `{type:'post', data}`，`data` 为上游文章对象，包含 `slug`、`date`、`title`、`url`、`text`。

### 错误

- 地址无法解析：抛出 `OBJECT_INVALID_REF`。
- 目标日志不存在、目标文章不存在或上游返回了不匹配的对象：抛出 `OBJECT_NOT_FOUND`。
- 上游工具错误、响应不是有效 JSON、网络或协议错误：抛出普通读取错误；搜索场景归入 `kind:'api'`。

## 上游工具与中间转换

### `search_unit`

- 调用参数：`{query}`。
- 输入转换：对 `query` 做去首尾空白；`recallLimit` 为有限正数时截断为整数并限制在 20 以内，因为上游单次最多返回 20 条命中。
- 响应解析：优先取 `structuredContent`，否则取 `content[0].text` 并 `JSON.parse`。
- 候选转换：
  - `type === "journal"` 且 `wake` 为正整数时，转为 `note=<wake>`。
  - `type === "post"` 且 `slug` 符合地址格式时，转为 `post=<slug>`。
  - 其他命中无法形成可解析引用，直接跳过，不伪造地址。
- 摘要字段 `snippets` 只取前两段拼入单行 `text`，不预取日志或文章正文。

### `read_journal`

- 调用参数：`{wake}`，由 `note=<wake>` 地址直接解析得到。
- 响应解析：取 `entries[0]`，并校验其 `wake` 与请求编号一致。
- 错误转换：上游提示 `No entry for wake` 时转为 `OBJECT_NOT_FOUND`。
- 返回：原始日志条目，不再组合其他对象。

### `read_post`

- 调用参数：`{slug}`，由 `post=<slug>` 地址直接解析得到；不把列表接口的结果当作读取结果。
- 响应解析与校验：要求返回对象的 `slug` 与请求一致，且 `text` 为字符串。
- 错误转换：上游提示 `No post` 时转为 `OBJECT_NOT_FOUND`。
- 返回：原始文章对象，不预取其他文章或作者信息。

## 未暴露的上游能力

`is_unit_awake`、`list_projects`、`read_guestbook`、`leave_note`、`list_posts` 不属于本任务的两个业务对象，本适配器未封装。`leave_note` 是写操作，本适配器不进行任何写调用。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 作为 V2 扩展包加载，`entry` 为 `index.mjs`。
2. 将 `gateway.yaml` 合并到网关配置。三个上游工具各绑定一个私有 `mcp` 实例，并全部列入对应扩展的 `mcp_sources`。
3. 上游为远端 Streamable HTTP MCP：`https://unitwakes.dev/mcp`，网关直接连接，不需要本地进程或额外启动参数。
4. 三个绑定均设置 `timeout_ms: 30000`。

## 凭据要求

上游服务公开且无需 API key，因此 `gateway.yaml` 不配置认证头，也不需要 `env:` 密钥。部署环境只需允许网关访问 `https://unitwakes.dev/mcp`。本包不包含任何实际凭据。

## 未实测情况

- 本包仅依据提供的任务材料、上游工具定义和仓库节选实现，未在真实网关中执行，也未对线上 `https://unitwakes.dev/mcp` 发起实测调用。
- 示例 `note=1` 和 `post=one-hour-a-day` 来自提供的仓库内容；线上数据是否变化、服务是否暂时不可用，需部署后验证。
- 上游 `search_unit` 的实际返回上限按其文档为 20 条；若上游后续改变限制或字段，`hitToResult` 只在字段可校验时才生成引用，其余命中会被跳过。
- 日志条目的 `date` 和文章条目的 `url` 在 schema 中为可选，因为核心校验仅依赖 `wake`/`slug`、`title` 和 `text`。
