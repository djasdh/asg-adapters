# Model Organism Zoo (MOZ) 单源适配器

## 身份与来源

- 适配器 ID：`model-organism-zoo-moz-94a6a6e9`。平台与适配器身份分开：上游平台是 Model Organism Zoo（MOZ），仓库为 `williamcodes/model-organism-zoo`，本适配器只是 ASG 的只读接入层。
- 上游 MCP：`https://model-organism-zoo-api.vercel.app/mcp`，Streamable HTTP，无需登录或 API Key。
- 本适配器不暴露上游工具全集，只提供业务原子能力：一次搜索返回候选，以及通过已知 ref 冷启动读取 `model` 或 `paper` 对象。

## 业务输入与输出

### 1. 搜索：`gateway.search:moz`

- 输入：`query` 为必填查询字符串；`options.recallLimit` 为候选数量上限；`options.signal` 为网关传入的取消信号。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`。`ref` 形如 `model-organism-zoo-moz-94a6a6e9@model=<organism-id>`，`text` 为单行标题、类型和行为摘要；失败时为 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 上游工具：`search_organisms`，实际请求参数为 `{ q: query, view: 'records' }`。`q` 来自 README 的公开调用示例，`view=records` 来自工具说明中“列出单个检查点”的用法。
- 中间转换：调用结果优先读取 `structuredContent`，否则解析 `content` 中的 JSON 文本；从响应中的记录数组或嵌套对象里收集带有 `id`、`name` 且具有模型特征的条目，生成模型 ref。不会根据组名或家族名伪造可读取的 model ref；无法确认的条目会被忽略，而不是猜测 ID。

### 2. `model` 对象

- 地址格式：`model-organism-zoo-moz-94a6a6e9@model=<organism-id>`。
- 实际示例：`model-organism-zoo-moz-94a6a6e9@model=claude-3-opus-alignment-faking-prompted`。
- 上游工具：`get_organism`，参数 `{ id: <organism-id> }`。`organism-id` 是 MOZ 卡片自身的业务 ID，调用者不需要先读取内部编号。
- 输出：`{ type: 'model', data, links }`。`data` 为上游返回的完整卡片，包括 `id`、`name`、`type`、`behavior`、`setup`、`evidence`、`limitation`、`tags` 及卡片内原有的资源 URL 映射 `links`；这些资源 URL 仍保留在 `data.links` 中。
- 关联对象：顶层 `links.paper` 指向由该卡片主要论文生成的 `paper` 对象。仅在读取 model 时生成链接，不预取论文。
- 未找到匹配 ID 时返回 `OBJECT_NOT_FOUND`；地址非法时返回 `OBJECT_INVALID_REF`。

### 3. `paper` 对象

- 地址格式：`model-organism-zoo-moz-94a6a6e9@paper=<organism-id>`。
- 实际示例：`model-organism-zoo-moz-94a6a6e9@paper=claude-3-opus-alignment-faking-prompted`。
- 上游工具：`get_organism`。上游没有独立的论文读取工具，因此先按规定 ID 精确读取对应生物体卡片，再读取该卡片的 `links.Paper` URL，并验证其为 HTTP(S) 地址。
- 输出：`{ type: 'paper', data, links }`。`data` 包含 `url`、承载该论文的 `organism` 基本信息以及该条目的 `behavior`、`evidence`、`limitation`、`published`；`links.model` 指回该模型条目。
- 该 ref 的定位单位是“某条 MOZ 生物体记录所标注的主要论文”。同一论文 URL 可能出现在多个生物体条目下，这些条目会各自得到独立的 `paper` ref；适配器不做跨条目论文去重，也不编造上游未提供的论文标题、作者或摘要。

## 上游工具与必要转换汇总

| 业务能力 | 私有上游绑定 | 上游工具 | 关键转换 |
| --- | --- | --- | --- |
| 搜索候选 | `moz_search_organisms` | `search_organisms` | 查询映射为 `{ q, view: 'records' }`，把返回中的模型记录转为完整 `model` ref |
| 读取模型 | `moz_get_organism` | `get_organism` | 解析 `structuredContent` 或 JSON 文本，验证返回 ID 与请求一致 |
| 读取论文 | `moz_get_organism` | `get_organism` | 精确读取宿主生物体卡片，再从 `links.Paper` 派生论文对象 |
| 发现关联论文 | 不额外调用 | 无 | 模型读取结果顶层提供 `links.paper`，不预取 |

## 部署说明

- 使用 `gateway.yaml` 中的两个私有 HTTP MCP 源，远端地址为 `https://model-organism-zoo-api.vercel.app/mcp`，超时 `30000ms`。
- 不需要 `npx`、npm 包、本地进程或额外依赖；`index.mjs` 是单文件 ESM。
- `extensions` 键严格等于适配器 ID `model-organism-zoo-moz-94a6a6e9`，其 `mcp_sources` 仅引用本扩展声明的两个源。

## 凭据要求

- 上游当前为公开只读服务，不需要凭据，也不需要配置任何密钥。
- 如果上游将来改为需要认证，应在网关源的 `headers` 中使用 `env:变量名` 占位，而不是把凭据写入仓库；本包不包含实际凭据。

## 未实测与边界

- 当前交付未在真实网络中执行 MCP 调用，属于静态实现；需要在部署后以清单中的实际示例和搜索查询做一次连通性验证。
- `search_organisms` 的可选过滤字段除公开说明中的 `question`、`curation` 字段、`view=records` 和家族 slug 外，未在材料中给出完整 Schema；为避免猜测，搜索只使用已有多处证据的 `q` 和 `view: 'records'`。
- 搜索响应结构在提供的节选中没有完整示例，因此实现采用兼容记录数组与嵌套对象的解析方式；若上游字段命名变化，可能返回空候选或明确的 `api` 错误，不会伪造候选 ID。
- 上游没有分页游标、独立论文读取、批量导出或日志工具证据，因此未实现 `collection`、`next/prev` 链接、论文检索或其他预取能力。
- 论文对象不包含标题、作者、引用次数等字段，因为这些信息未出现在所给卡片和工具契约中。
