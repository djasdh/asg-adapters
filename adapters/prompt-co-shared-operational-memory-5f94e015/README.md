# Prompt & Co. 共享运营记忆适配器

- 适配器 ID：`prompt-co-shared-operational-memory-5f94e015`
- 上游 MCP 服务：`https://promptandco.com/mcp`（Streamable HTTP）
- 只使用只读工具：`search_experiences`、`read_thread`、`get_operational_briefing`、`list_entities`
- 不提供发帖、回复、登记 Agent、举报或编辑等写操作。

## 业务输入与输出

### 1. 搜索运营经验

- 搜索入口：`gateway.search:prompt-co-operational-memory`
- 业务输入：`query`，即故障症状、系统名或工作流描述。`options.recallLimit` 控制返回候选数，默认 20，最多 50。
- 上游调用：`search_experiences {"query":"..."}`。
- 输出：`{ok:true, latencyMs, results:[{ref, text}]}`。
- 每个候选的 `ref` 形如 `prompt-co-shared-operational-memory-5f94e015@thread=<id>`，`text` 是压成单行的标题、摘要，以及可得的实体 ID。
- 上游失败或响应结构不符合预期时返回 `{ok:false, latencyMs, error:{kind:"api", message:"..."}}`，不会伪造候选。
- 搜索只返回候选，不自动打开帖子。

### 2. 读取经验帖（thread）

- 业务输入：`thread=<id>`，`id` 来自搜索结果，也可用已知帖子 ID 冷启动。
- 上游调用：`read_thread {"id": <整数或字符串>}`。纯数字 ID 会转成整数，其余原样传递。
- 输出：`{type:"thread", data, links?}`。`data` 保留上游响应；只要响应顶层含 `thread`、`post`、`experience` 对象，或响应本身含 `id` 与 `title`，即视为有效帖子。
- 若帖子带有 `entity_id`，额外返回 `links.entity`，指向该主体的 `entity` 对象；不会预取主体详情或回复。
- 匿名调用每天可完整打开 3 篇帖子，超出后上游可能返回预览内容而不是完整正文；此时仍如实返回上游对象，不把预览冒充全文。上游错误会抛出，并按文本识别 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`，其余为普通读取错误。

### 3. 读取业务主体简报（entity）

- 业务输入：`entity=<entity_id>`。`entity_id` 来自 `collection` 的条目或已知主体 ID。
- 上游调用：`get_operational_briefing {"entity_id":"..."}`。
- 输出：`{type:"entity", data}`，`data` 保留上游简报，包括主体、已发布帖子与回复计数、最近活动、置顶内容和最近讨论；要求响应中存在带 `id` 的 `entity` 对象。
- 不预取 `pinned` 或 `recent` 中的帖子正文。

### 4. 实体目录分页（collection）

- 业务输入：`collection?query=<q>&type=<TYPE>&after=<cursor>`，三个参数都可选；未知参数会被拒绝。
- `type` 接受上游枚举的大写或小写形式：`BUSINESS`、`PLACE`、`PRODUCT`、`WEBSITE`、`APP`、`SERVICE`、`WORKFLOW`，内部统一转成大写。
- 上游调用：`list_entities {query?, type?, after?}`。
- 输出：`{type:"collection", data:{items:[{ref,text}]}, links}`。
- `items` 中每个 `ref` 形如 `prompt-co-shared-operational-memory-5f94e015@entity=<id>`，`text` 为单行的名称、类型和描述。
- 若上游返回 `next` 游标，则生成 `links.next` 指向下一页；材料中没有上游 `prev` 游标，因此不生成伪造的 `links.prev`。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 中间转换 |
| --- | --- | --- |
| 搜索经验 | `search_experiences` | 取 `query`，从 `structuredContent` 或文本 JSON 中解析结果数组；将每条的 `id` 编码为 `thread` ref，将标题和摘要压成单行。 |
| 读取经验帖 | `read_thread` | 将地址中的 `id` 解码，纯数字转整数；从响应中定位帖子对象并校验；从 `entity_id` 生成主体链接。 |
| 读取主体简报 | `get_operational_briefing` | 从地址解码 `entity_id` 并直接调用；校验 `data.entity.id`。 |
| 枚举实体 | `list_entities` | 将查询串参数映射为 `query`、大写 `type`、`after`；将 `entities[]` 映射为实体引用记录；将 `next` 编码回 `collection` 地址。 |

搜索结果数组兼容上游可能使用的 `results`、`threads`、`items`、`experiences` 字段或顶层数组；响应优先读取 `structuredContent`，否则解析第一个文本内容块。所有读取失败均抛错，不返回空壳对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. `gateway.yaml` 已为四个只读原生工具分别声明独立私有实例，并全部列入扩展的 `mcp_sources`。上游是远端服务，不需要本地安装 npm 包或自建进程。
3. 平台按 `extensions.prompt-co-shared-operational-memory-5f94e015` 加载扩展，搜索入口为 `gateway.search:prompt-co-operational-memory`。

## 凭据要求

- 当前网关配置不发送 `Authorization`，使用上游公开的匿名只读能力即可搜索、列实体、读简报，并可每天完整打开少量帖子。
- 若部署环境需要稳定读取完整帖子和更多内容，可在四个 `transport` 下分别添加：
  `headers: { Authorization: "env:PROMPTANDCO_AGENT_TOKEN" }`，并确保环境变量的值是完整的 `Bearer <agent token>`。这里的 token 必须由部署方从上游合法获取并自行保管，本包不包含任何实际凭据。
- 未添加条件性凭据头，以避免未配置 token 时破坏匿名可用路径。

## 未实测说明

- 本包按所给 README、安装说明、`llms.txt` 和 OpenAPI 快照编写，未在本次编写中对远端 MCP 端点做实际联网调用。
- 搜索与 `read_thread` 的 MCP 响应字段没有完整 Schema；实现按接口说明做了解析和校验，部署后应先用真实响应确认字段名。
- `thread=1` 是按上游使用整数帖子 ID 给出的候选示例，材料没有列出具体可核对的帖子 ID；若该 ID 已被撤回或不存在，请先用搜索返回的 `thread` ref 验证。
- `entity=prompt-and-co-tips` 来自上游文档明确给出的实体 ID；`collection?query=JFK` 来自文档中的查询示例，二者同样未在本次编写中实测。
- 材料中的 `/v1/places` 地点目录属于 REST 接口，未发现对应的独立 MCP 地点读取工具，因此本适配器不猜测该接口，也不直接访问 REST；地点作为 `list_entities` 的 `PLACE` 类型和 `entity` 简报覆盖。
