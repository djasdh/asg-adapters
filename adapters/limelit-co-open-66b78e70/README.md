# limelit-co-open-66b78e70

自托管 **Limelit Open**（`limelit-co/open`）AI 可见性追踪实例的单源只读适配器。所有能力都通过 `ctx.mcp.call` 调用上游 MCP 的只读工具完成，不保存状态、不依赖之前的搜索或会话，任何已知 ref 都可冷启动读取。

## 关于任务对象清单

任务元数据列出了 `answer`、`music-track`、`shipment`。在上游仓库的树、MCP 工具与 Schema 中，只有 `answer`（`list_chats` / `get_chat`）存在；`music-track`、`shipment` 没有任何对应工具或数据结构。为避免用空壳对象冒充数据，本适配器不声明这两个类型，只声明可查证的 `answer` 及同属该实例的业务对象。

## 业务对象

| 类型 | 地址格式 | 上游工具 | 说明 |
|---|---|---|---|
| `answer` | `limelit-co-open-66b78e70@answer=<id>` | `get_chat` | 一条 AI 回答全文：文本、品牌提及、引用来源、fan-out 搜索、token 计数 |
| `prompt` | `limelit-co-open-66b78e70@prompt=<id>` | `list_prompts` | 被跟踪的提示词（含停用项） |
| `competitor` | `limelit-co-open-66b78e70@competitor=<domain>` | `list_competitors` | 竞争者，域名是业务标识键 |
| `target` | `limelit-co-open-66b78e70@target=<spec>` | `list_targets` | 引擎目标，如 `chatgpt:openai:online` |
| `source` | `limelit-co-open-66b78e70@source=<host>` | `list_source_urls` | 被引用站点及其被引页面（裸主机名，如 `otterly.ai`） |
| `overview` | `limelit-co-open-66b78e70@overview=<days>` | `get_overview_kpis` | 窗口概览：可见度、声量份额、引用份额、排名、头部来源 |
| `history` | `limelit-co-open-66b78e70@history=<days>` | `get_kpi_history` | 逐日可见性序列 |
| `matrix` | `limelit-co-open-66b78e70@matrix=<metric>` | `get_matrix` | 提示词 × 目标网格，metric 为 `visibility`、`sov` 或 `position` |
| `property` | `limelit-co-open-66b78e70@property=active` | `get_active_property` | 当前品牌属性与设置状态 |
| `collection` | `limelit-co-open-66b78e70@collection=<kind>[?offset=<n>&prompt_id=<n>&target=<spec>]` | `list_chats` / `list_prompts` / `list_competitors` / `list_targets` | 引用记录数组与翻页链接 |

### 业务输入与输出

- `resolve(address, { signal, version }, ctx)`：输入完整 ref 或去掉适配器前缀的 `type=value`；输出 `{ type, data, links? }`。
  - `data` 为对应对象的真实上游响应；不把工具错误当作数据。
  - `links` 是对关联对象的可解析引用，不预取：`answer` → `prompt`、`answers`（该提示词的回答集合）、`target`；`prompt` → `answers`；`competitor` → `overview=30`；`target` → `answers`（按 target 过滤）、`matrix=visibility`。
  - `collection`：`data.items` 为 `{ref, text}` 引用记录数组；`answers` 每页 50 条，通过 `links.next` / `links.prev` 翻页，可带 `prompt_id` 或 `target` 查询参数。
- `engine.runtime.search(query, options, ctx)`：输入查询文本、`options.recallLimit`（默认 10，最大 100）与 `options.signal`；输出 `{ ok, latencyMs, results }` 或 `{ ok:false, latencyMs, error:{kind:'api', message} }`。每条结果 `text` 均为单行，`ref` 可直接调用 `resolve`。
- 错误码：`OBJECT_INVALID_REF`（地址/取值格式错误）、`OBJECT_NOT_FOUND`（按 ID/域名/目标精确定位失败）、`OBJECT_AUTH_REQUIRED`（上游报认证/令牌问题）、`OBJECT_UPSTREAM_ERROR`（上游返回不可解析或其它调用错误）、`OBJECT_ABORTED`（signal 已取消）。

## 上游工具与中间转换

| 本适配器操作 | 上游工具 | 转换要点 |
|---|---|---|
| 读取回答 | `get_chat` | `answer=<id>` 必须为正整数；传给 `{ id }`；校验返回的 `data.id` 与请求一致，否则 `OBJECT_NOT_FOUND` |
| 定位提示词 | `list_prompts` | 固定传 `{ include_inactive: true }` 以便冷启动读取停用提示词；按 `id` 精确匹配，不取近似项 |
| 定位竞争者 | `list_competitors` | 地址值解码、去空白、小写后与返回的 `domain` 小写精确匹配 |
| 定位目标 | `list_targets` | 地址值解码后与配置的 `target` spec 精确匹配 |
| 读取来源 | `list_source_urls` | 校验裸主机名（`^[a-z0-9.-]+$`），传 `{ value: host }`；使用上游默认 30 天/最多 50 个 URL，并校验 `urls` 为数组 |
| 读取概览 | `get_overview_kpis` | `overview=<days>`，days 限 1–365，传 `{ days }` |
| 读取趋势 | `get_kpi_history` | `history=<days>`，days 限 1–366，传 `{ days }` |
| 读取矩阵 | `get_matrix` | `matrix=<metric>`，只允许 `visibility` / `sov` / `position`，传 `{ metric }` |
| 读取属性 | `get_active_property` | 仅接受 `property=active`，无需参数 |
| 回答集合 | `list_chats` | `{ limit: 50, offset, prompt_id?, target? }`；用返回的 `total` 与当前页条数判断 `next`/`prev`；只为带合法正整数 `id` 的行生成 ref |
| 提示词/竞争者/目标集合 | `list_prompts` / `list_competitors` / `list_targets` | 上游一次返回全量数组，逐行转成 `{ref, text}`，过滤无法生成合法 ref 的行 |
| 搜索 | `list_prompts`、`list_chats`、`list_competitors`、`list_targets`、`list_top_sources` | 上游没有全文搜索工具；搜索在适配器内对最近 100 条回答、全部提示词/竞争者/目标、近 30 天最多 50 个头部来源做小写 token 本地过滤，按命中 token 比例与出现顺序排序，截断 `recallLimit`。这不是上游全文检索 |

所有工具返回都优先读取 `structuredContent`；若不存在则解析 `content[0].text` 的 JSON。上游 `isError` 一律抛错，不返回部分/伪造数据。搜索用 `Promise.all` 并发读取，任一上游调用失败即整体返回 `ok:false`。数组字段缺失或类型错误时报 `OBJECT_UPSTREAM_ERROR`。

## 部署

1. 准备上游实例（仓库 `limelit-co/open`，Go 1.25+）：
   - 下载 release 中的 `limelit` 二进制，或 `go install github.com/limelit-co/open/cmd/limelit@latest`；将 `limelit` 放入网关进程的 `PATH`（或把 `gateway.yaml` 的 `command` 改为绝对路径）。
   - 按上游 README 配置 `limelit.yaml`（品牌、竞争者、提示词、targets），在实例目录运行 `limelit serve`，通过 `http://localhost:1515` 完成设置并至少运行一次评估，才有回答和指标数据。
   - 将本包 `gateway.yaml` 中每个 stdio `env.LIMELIT_DATA_DIR` 从占位 `/data` 改为 `limelit serve` 使用的同一数据目录（包含 `limelit.db`）。也可以改用远端 HTTP MCP：`limelit serve` 暴露 `/mcp`，transport 改为 `{type: http, url: "http://<host>:1515/mcp", headers: {Authorization: "env:LIMELIT_MCP_AUTHORIZATION"}}`，但需要先在实例设置中生成 token 或设置 `LIMELIT_MCP_TOKEN`。
   - 上游 `limelit mcp` 启动时会打开数据目录与密钥存储，即使只调用读工具，也应给网关进程数据目录的读写权限。
2. 网关加载本扩展包：`gateway.yaml` 中 `extensions` 键严格为 `limelit-co-open-66b78e70`，`mcp_sources` 列出全部 11 个私有只读来源，每个来源只绑定一个上游工具，`adapter_only: true`，不把工具逐个暴露给用户。
3. 搜索能力：manifest 声明 `provides: ["search"]`，`search_engines[0].id`、导出的 `engine.id` 与 `engine.group/name` 严格一致（`gateway.search:limelit-co-open-66b78e70`）。

## 凭据与数据条件

- 本适配器自身不需要任何凭据，不发送密钥；`gateway.yaml` 不含实际 token，远端 HTTP 方式仅使用 `env:NAME` 占位。
- 读取已存储数据不需要模型供应商密钥；但要让实例产生数据，需要在上游完成设置并提供 OpenAI / Anthropic / Perplexity / Google / SearchAPI 等供应商密钥，或通过 `limelit login` 使用免费 Limelit Cloud key。
- 上游公开演示 `demo.limelit.co` 运行只读模式，其 MCP HTTP 端点同样要求 bearer token，因此没有已验证的“无凭据公开动态数据”示例；本适配器面向用户自己的或已授权的自托管实例。
- manifest 中的 examples 使用上游文档出现的合法格式（如 `answer=1`、`competitor=otterly.ai`、`target=chatgpt:openai:online`、`source=otterly.ai`、`overview=30`）。它们只有在目标实例确实存在该 ID/域名/目标时才能读到数据；ID 与配置因实例而异，需要先用搜索或 collection 获取实际 ref，找不到时返回 `OBJECT_NOT_FOUND`，不会退而取第一项。

## 未实测与限制

- 未在真实运行的 Limelit Open 实例上执行过端到端联调：以上工具名、参数、返回字段均来自仓库 `internal/mcpserver/tools.go`、`server.go` 的 MCP 注册代码与响应结构体，未经实际进程验证。
- 搜索是本地过滤而非上游全文检索：回答只覆盖最近 `limit=100` 条，来源只覆盖近 30 天 `limit=50` 个头部站点；其余提示词、竞争者、目标全量参与。中文分词未做特殊处理，按空白切分小写 token。
- `source` 对象使用上游默认窗口（30 天）与默认 limit（50），地址中未开放天数/条数参数；`matrix` 使用上游无窗口的 `get_matrix`，只映射 metric 参数。
- 若上游响应字段或 MCP SDK 的返回封装与源码推断不同，需要在 `payloadOf`、`requireArray` 与各 `resolve*` 中按实际响应调整。
