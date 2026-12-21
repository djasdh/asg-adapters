# Wwai Bio Microscope 适配器

适配器 ID：`wwai-bio-microscope-5eb07791`

## 上游

- 服务：Wwai Bio Microscope（`com.wwaibio/microscope`，版本 `1.0.0`）
- 仓库：`stellarx-global/wwai-bio-microscope`
- 远端地址：`https://mcp.wwaibio.com/mcp`
- 传输：Streamable HTTP，只读 MCP
- 上游说明：提供 212 份真实光学显微切片、微米比例尺、NGSS 关联和 212 份观察指南

本适配器只使用已公开的三个只读工具：

| 上游工具 | 用途 |
| --- | --- |
| `search_microscope_slides` | 按关键词、学名、类别或 NGSS 代码检索切片 |
| `inspect_microscope_slide` | 读取切片元数据、放大倍率与比例尺信息 |
| `get_biology_observation_guide` | 读取切片对应的结构化观察指南 |

## 地址与对象

适配器命名空间为 `wwai-bio-microscope-5eb07791`。

| 对象类型 | 地址格式 | 说明 |
| --- | --- | --- |
| `slide` | `wwai-bio-microscope-5eb07791@slide=<切片标识>` | 单个切片，调用 `inspect_microscope_slide` |
| `observation` | `wwai-bio-microscope-5eb07791@observation=<切片标识>` | 单个观察指南，调用 `get_biology_observation_guide` |
| `slides` | `wwai-bio-microscope-5eb07791@slides=<URL 编码查询词>` | 切片检索结果集合，每项为 `slide` 引用 |

示例：

- `wwai-bio-microscope-5eb07791@slide=onion-epidermis`
- `wwai-bio-microscope-5eb07791@observation=onion-epidermis`
- `wwai-bio-microscope-5eb07791@slides=MS-LS1-2`

`slide` 与 `observation` 之间提供双向业务链接。`slide` 的标识优先取上游结果中的 `slug`、`slide_id` 或 `id`；若都没有，则从切片 URL 的最后一段提取。检索集合仅生成能够解析的 `slide` 引用，不生成不可解析的占位引用。

搜索入口 `gateway.search:wwai-bio-microscope-5eb07791` 返回单行文本形式的切片引用，正文由标题、学名、NGSS、放大倍率、类别、摘要和链接组成，去掉换行；支持 `options.recallLimit` 和 `options.signal`。

## 部署

采用远端 HTTP，不需要本地 npm 包，也不需要启动 stdio 子进程。将 `gateway.yaml` 中的三个源绑定到对应 MCP 工具，再在 `extensions.wwai-bio-microscope-5eb07791.mcp_sources` 中汇总即可。

## 凭据要求

上游说明将 `https://mcp.wwaibio.com/mcp` 标为公开只读端点（`Auth: None`），因此本适配器和网关片段不配置任何认证头或密钥，也不包含实际凭据。若部署环境对该端点追加访问控制，需要由网关侧另行配置认证；当前交付不假设存在任何可用密钥。

## 未实测情况与实现假设

- 本次交付未联网调用上游，未执行真实 `resolve` 或搜索请求，因此不保证线上端点当前可用性或返回内容与交付时一致。
- 提供的材料包含工具名称与用途说明，但未包含三个工具的完整输入、输出 JSON Schema。实现按常见命名假设检索参数为 `query`，读取切片与观察指南的参数为 `slide_id`；如上游实际 Schema 不同，需要同步修改 `index.mjs` 中的调用参数。
- 响应解析兼容 `structuredContent` 和文本 `content` 中的 JSON；检索结果数组兼容 `slides`、`results`、`items`、`matches`、`data`、`result` 等包裹键。实际返回结构未经过联网验证。
- 上游未提供分页说明，因此当前不生成 `next` 或 `prev` 链接。
- 材料只公开了 `slide`、`observation`、`slide` 检索三类能力，没有可查证的 profile 工具或 profile 业务对象，故未声明 `profile`，避免用空壳对象冒充数据。
- 所有调用均为只读查询，不调用任何写操作。
