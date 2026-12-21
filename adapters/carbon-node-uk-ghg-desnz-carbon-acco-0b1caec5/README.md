# Carbon Node UK 适配器（adapterId：`carbon-node-uk-ghg-desnz-carbon-acco-0b1caec5`）

本适配器把 Carbon Node UK 远程 MCP 服务中已文档化的 `search_uk_factors` 工具收敛为两个业务原子能力：一次关键词搜索返回候选，以及按 ref 读取单个排放因子。仅通过 `ctx.mcp.call` 只读访问上游，不复制上游工具清单，也不在适配器内做跨条目计算、筛选、汇总或导出。

## 业务对象

- 对象类型：`carbon`
- 含义：英国 DESNZ/DEFRA 2020–2026 温室气体排放因子条目，保留上游返回的原始因子字段（名称、范围、单位、目录链接等）。
- 引用格式：`carbon-node-uk-ghg-desnz-carbon-acco-0b1caec5@carbon=<id>`
- `<id>` 的来源：优先取上游因子记录中的 `id`、`factor_id`、`factorId`、`slug` 或 `code`；若均不存在，则尝试从上游返回的永久 Catalog URL 末段路径推导。推导不出稳定标识的候选不会生成 ref。
- 示例：`carbon-node-uk-ghg-desnz-carbon-acco-0b1caec5@carbon=natural-gas`。该示例仅展示地址格式，未用真实凭据实测；实际 id 取决于上游 `search_uk_factors` 返回的字段或 Catalog URL 末段。

## 业务能力一：搜索候选

业务输入：

- `query`：必填，非空检索词（例如燃料、活动或供应商关键词）。
- `options.recallLimit`：可选，返回候选数量上限；未提供时返回上游可提取的全部候选。
- `options.signal`：可选取消信号，透传给 `ctx.mcp.call`。

业务输出：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }, ...] }`。每个 `ref` 可直接交给对象读取能力；`text` 是单行候选摘要，包含因子名称/描述及目录链接（若有），并截断到 600 字符以内。
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`，例如关键词为空、上游返回非 JSON、上游工具报错或需要有效凭据。

## 业务能力二：按 ref 读取指定因子

业务输入：

- 完整的适配器 ref，地址部分形如 `carbon=<id>`，其中 `<id>` 可做百分号编码。

业务输出：

- 成功：`{ type: 'carbon', data }`，`data` 为上游返回的匹配因子对象原样内容。
- 失败：抛出带 `code` 的错误：
  - `OBJECT_INVALID_REF`：地址格式或编码无效。
  - `OBJECT_AUTH_REQUIRED`：上游错误信息表明需要鉴权/订阅/API Key。
  - `OBJECT_NOT_FOUND`：上游搜索无结果，或结果中没有与 `<id>` 精确相等的因子标识。不会把近似匹配或首项当作指定对象。
  - 其他上游/网络错误原样向上抛出。

## 上游工具与中间转换

- 唯一绑定的上游工具：`search_uk_factors`（Carbon Node UK 远程 MCP，Streamable HTTP）。
- 适配器将搜索词放入参数 `keyword` 调用 `search_uk_factors`；该参数名依据节选 README 中“按 keyword 搜索”的描述推断，节选未提供完整 JSON Schema。
- 读取结果时优先使用 MCP `structuredContent`，否则解析 `content` 中的文本 JSON。
- 从返回载荷中按常见容器键（`results`、`factors`、`items`、`matches`、`records`、`data`）限深查找“看起来像因子”的对象数组；不猜测不存在的字段值，提取不到稳定标识的结果会被跳过。
- 搜索：把每条因子转换为 `{ ref, text }`，按 id 去重，再按 `recallLimit` 截取。
- 读取：把 `<id>` 转为搜索关键词（将 `-`/`_` 换成空格），重新调用 `search_uk_factors`，仅在结果中按因子标识做大小写不敏感的精确匹配后返回该因子。
- 不预取关联对象，不生成外部 URL 的伪内部链接，不调用计算、批量、单位换算、SIC 支出或预设等其他上游工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放到网关扩展目录，并保留本 README。
2. 合并 `gateway.yaml`：`search.sources.carbon_uk_search_factors` 是只读私有源（`adapter_only: true`），`extensions` 键严格使用 manifest 的 adapterId，`mcp_sources` 指向该源。
3. 网关启动后，搜索入口身份为 `gateway.search:carbon-uk`，与 manifest 的 `search_engines[].id` 一致。

## 凭据要求

- 上游 `https://carbonnode.co.uk/mcp` 要求 `Authorization` 请求头，官方文档说明需要使用活跃的 **Pro（约 £99/月）或 Enterprise** 订阅的 API Key，格式为 `Bearer <API Key>`。
- 在网关运行环境中设置环境变量 `CARBONNODE_AUTHORIZATION`，其值必须包含 `Bearer ` 前缀和真实 API Key（例如 `Bearer <你的 Carbon Node API Key>`）。`gateway.yaml` 只使用 `env:CARBONNODE_AUTHORIZATION` 占位，不包含实际凭据。
- 未提供凭据时：搜索能力会返回 `ok:false` 且错误信息来自上游；读取能力通常会抛出 `OBJECT_AUTH_REQUIRED`（取决于上游错误文本中是否包含 401/403/API Key 等提示）。上游另有 OAuth 端点，但本适配器按服务清单配置的是 Bearer API Key，不实现 OAuth 流程。

## 未实测情况与已知假设

- 本次交付未对 `https://carbonnode.co.uk/mcp` 发起真实调用，也未持有任何 Carbon Node 凭据，因此搜索参数、响应字段、示例 ref 均未实测。
- 节选材料只给出了工具名称和自然语言功能说明，没有给出 `search_uk_factors` 的输入/输出 JSON Schema。适配器据此仅使用推断的参数名 `keyword`，并对响应采用结构化/文本 JSON 加通用数组提取的容错解析。若上游实际参数名或响应结构与假设不同，适配器会返回上游错误或空候选，而不会伪造因子、ID 或目录链接。
- 未适配 `evaluate_uk_ghg_report`、`get_uk_report_presets`、`convert_uk_units`、`calculate_emission`、`calculate_batch`、`calculate_uk_sic_spend`、`smart_lookup_factor`，因为节选未给出其参数与响应契约，且计算与组合分析应由 Agent 在获得因子数据后自行决定。
- 示例 ref `natural-gas` 未经验证；真实可用 ref 应以在线搜索返回的 `ref` 为准。
