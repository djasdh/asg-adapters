# heatmapseo-9a594f38

HeatmapSEO 的 ASG 单源适配器。上游是远端 Streamable HTTP MCP 服务：

- 地址：`https://app.heatmapseo.com/mcp`
- 认证：请求头 `Authorization: Bearer <HeatmapSEO API key>`，密钥只在网关中通过 `env:HEATMAPSEO_API_KEY` 注入。
- 工作区限制：上游工具调用按 API key 所属工作区隔离；无凭据只能做 MCP 握手和工具列表，不能读取业务数据。
- 套餐限制：上游 MCP 端点要求工作区具备 `agents` 能力；无该能力时工具调用会被拒绝，适配器将其归类为 `OBJECT_AUTH_REQUIRED`。

## 业务能力

### 1. 搜索商家

- 业务输入：`query` 字符串，例如商家名加城市、Google 地图链接、Place ID、CID 或 `lat,lng`。空查询返回 `{ok:false}`。
- 业务输出：`{ok:true, latencyMs, results:[{ref,text}]}`。每个 `text` 是单行摘要，包含商家名、类别、地址、评分、评价数和标识；`ref` 是可直接交给 `resolve` 的 `business` 引用。
- 上游工具：`find_business`，通过私有源 `heatmapseo_find_business` 调用。
- 中间转换：把上游文本响应中的逐行 JSON 商家记录解析为候选；优先用 `placeId` 生成引用，其次用 `cid`，最后用 `q` 查询引用。`recallLimit` 限制返回候选数，默认 10，最多 50。不预取商家详情以外的关联对象。

### 2. 读取商家对象 `business`

- 地址格式：
  - `heatmapseo-9a594f38@business=placeId:<placeId>`
  - `heatmapseo-9a594f38@business=cid:<cid>`
  - `heatmapseo-9a594f38@business=q:<urlencoded-query>`
- 业务输入：上述任一地址。
- 业务输出：`{type:"business", data:<上游商家记录>}`。
- 上游工具：`find_business`，通过私有源 `heatmapseo_find_business` 调用。
- 中间转换：将地址中的标识解码为 `find_business` 的 `query`。`placeId` 和 `cid` 必须精确匹配；`q` 仅在唯一结果或精确匹配 `id`/`name` 时返回，匹配多个或没有匹配时抛出 `OBJECT_NOT_FOUND`，不会擅自取第一项。
- 示例：`heatmapseo-9a594f38@business=placeId:ChIJN1t_tDeuEmsRUsoyG83frY4` 使用公开的 Google Place ID，上游 `find_business` 描述明确支持 Place ID 查询；实际调用仍需有效的 HeatmapSEO API key。

### 3. 读取客户机构对象 `agency`

- 地址格式：`heatmapseo-9a594f38@agency=<urlencoded-client-id>`。
- 业务输入：客户 ID。
- 业务输出：`{type:"agency", data:<get_client 解析结果>}`；若结果中带有商家且存在 `placeId` 或 `cid`，额外返回 `links.business`。
- 上游工具：`get_client`，通过私有源 `heatmapseo_get_client` 调用，参数为 `{id}`。
- 中间转换：解析 `structuredContent`，否则解析 JSON 或逐行 JSON；无法解析时保留 `{text}` 文本兜底。只有能构造出可解析的 `placeId`/`cid` 引用时才提供 `links.business`，不生成查询型猜测链接。
- 说明：该对象属于工作区私有数据。清单中的 `agency` 示例是格式示例，实际读取需要工作区中存在对应客户 ID。

### 4. 读取地理网格扫描对象 `map`

- 地址格式：`heatmapseo-9a594f38@map=<scan-id>`。
- 业务输入：扫描 ID。
- 业务输出：`{type:"map", data:<扫描记录>}`；若上游返回 `{scan:...}` 包装，则取出 `scan`。
- 上游工具：`get_scan`，通过私有源 `heatmapseo_get_scan` 调用，参数为 `{id}`。
- 中间转换：与 `agency` 相同，优先读取结构化内容，其次解析 JSON 文本，最后保留 `{text}`。
- 说明：该对象属于工作区私有数据。清单中的 `map` 示例是格式示例，实际读取需要工作区中存在对应扫描 ID。

## 未实现的能力与原因

- `citation`、`review`：节选只出现了 `run_reviews` 这类会产生费用的执行工具名称，以及 Web API 路由，未提供可验证的只读 MCP 工具名和参数 Schema。适配器不调用写工具或花费工具，也不猜测 `get_citation`、`get_review` 等名称，因此未声明这两类对象。
- `list_scans`、`list_clients`、`list_gbp_audits`：节选只明确提到工具名，没有给出稳定可解析的分页集合输出格式。为避免把文本行误当集合引用，未实现集合对象；可通过已知 ID 直接冷启动读取 `agency` 和 `map`。
- `get_gbp_audit`、`list_gbp_audits`：属于 GBP 审计对象，不在本次请求的对象清单内，未声明。
- 所有写操作、扫描创建、审计运行、评论运行、引用检查运行和预算查询均未暴露。

## 上游工具与私有源映射

| 私有源 | 上游工具 | 用途 |
| --- | --- | --- |
| `heatmapseo_find_business` | `find_business` | 搜索商家、按 Place ID/CID/精确查询定位商家 |
| `heatmapseo_get_client` | `get_client` | 读取客户机构 |
| `heatmapseo_get_scan` | `get_scan` | 读取地理网格扫描 |

`index.mjs` 只通过 `ctx.mcp.call` 调用上述私有源；上游工具名只出现在 `gateway.yaml` 中。

## 搜索运行时

- 导出 `engine.id = gateway.search:heatmapseo-9a594f38`
- `engine.group = gateway.search`
- `engine.name = heatmapseo-9a594f38`
- 满足 `engine.id === gateway.search:${engine.name}`，且与 manifest 的 `search_engines[0].id` 一致。
- 失败时返回 `{ok:false, latencyMs, error:{kind:"api", message:"失败原因"}}`，不把上游错误文本当成候选。

## 部署与凭据

1. 在 ASG 网关环境变量中设置 `HEATMAPSEO_API_KEY`，值为 HeatmapSEO 的 API key（在 HeatmapSEO 的 Settings → API keys 创建，通常以 `hs_` 开头）。不要把密钥写入 YAML、README 或源码。
2. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按 ASG 扩展包结构部署；`gateway.yaml` 中的 `extensions` 键必须是 `heatmapseo-9a594f38`，与 manifest 的 `id` 完全一致。
3. 网关会用 `Authorization: Bearer env:HEATMAPSEO_API_KEY` 作为远端 MCP 请求头。若目标网关只支持将 `env:NAME` 作为完整头值，请按该网关的占位符规则调整为对应的 Bearer 注入形式，但不得改为明文密钥。
4. 确保 API key 所属工作区具备 `agents` 能力，否则上游会拒绝工具调用。

## 解析与错误约定

- 成功：优先使用 `structuredContent`；否则解析 `content[].text`，先尝试整体 JSON，再尝试逐行 JSON。
- 无法解析为 JSON 时，对象读取返回 `{text}`，搜索则返回空候选，不伪造字段。
- 认证或权限错误归类为 `OBJECT_AUTH_REQUIRED`；未找到、多个匹配或空结果归类为 `OBJECT_NOT_FOUND`；地址格式错误抛出 `OBJECT_INVALID_REF`。
- 未找到唯一目标时停止，不把近似匹配的第一项当成指定对象。

## 未实测情况

- 本次交付没有可用的 HeatmapSEO API key，未对 `https://app.heatmapseo.com/mcp` 做真实联网调用，所有工具调用均未实测。
- `find_business` 的输入和文本响应格式来自 `lib/server/mcp/server.ts` 中的工具定义与处理逻辑，证据最充分。
- `get_client`、`get_scan` 的工具名来自同一文件的说明文字，参数按 `{id}` 传递；其完整输出 Schema 未出现在节选中。适配器对结构化内容、整体 JSON、逐行 JSON 和纯文本都做了兼容，但真实返回格式仍需在有凭据环境验证。
- 未验证 `agency` 和 `map` 示例 ID 在具体工作区中是否存在；它们只用于展示可解析的地址格式。生产使用时应先通过上游搜索结果或工作区数据获得真实 ID。
- 未验证网关对 `Authorization: "Bearer env:HEATMAPSEO_API_KEY"` 的具体替换行为；部署时需按目标 ASG 网关版本确认。
