# carbon-93145a0b — Carbon MCP 单源适配器

本扩展包把托管的 Carbon MCP 只读检索能力收敛为业务原子能力：一次搜索给候选，一次对象读取返回指定组件、图表示例清单或一页文档检索结果。平台身份（Carbon MCP 远端服务）与适配器身份（`carbon-93145a0b`）分开，不暴露上游工具清单式接口。

## 业务能力与输入输出

### 1. 搜索 `gateway.search:carbon-93145a0b`

- 输入：`query` 查询词；`options.recallLimit` 召回数（默认 8，上限 20）；`options.signal` 取消信号（调用前检查）。
- 上游：`code_search`，参数 `{ query, size }`；不传 `filters`，避免把未确认的框架条件强加给检索。
- 输出成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。`ref` 形如 `carbon-93145a0b@carbon=react/button`，只返回可解析为 `carbon` 对象的候选；`text` 为单行名称、类型与描述。
- 输出失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 仅将 `component_type` 为 `React` 或 `Web Components` 且 `component_id` 为合法短横线标识的命中转为候选；其他命中（如图标、无法确认身份的行）跳过。

### 2. `carbon` 对象

地址形式：

- `carbon-93145a0b@carbon=react/<component_id>`：读取 React 组件代码条目。
- `carbon-93145a0b@carbon=web-components/<component_id>`：读取 Web Components 组件代码条目。
- `carbon-93145a0b@carbon=chart/<framework>/<chart_type>[/<variant>]`：读取 Carbon Charts 示例清单；省略 `variant` 时沿用上游的默认变体解析规则。

输入即地址，不需要调用者先获取内部 ID。组件读取时由适配器把 `react` / `web-components` 转为上游 `filters.component_type` 的 `React` / `Web Components`，并以 `component_id` 作为查询词与精确过滤条件；查询词中不加入 `react` 等会触发 AI Chat 路由的词。返回 `{ type: "carbon", data }`：

- 组件：`data` 为上游 `code_search` 精确命中的组件条目，保留其 `component_id`、`component_name`、`component_type`、`variants`、`imports`、`props_catalog` 等实际字段；变体直接内嵌在条目中，不预取其源码之外的关联对象。
- 图表：`data` 为上游 `get_charts` 在 `mode: "full"` 下的响应，包含可用变体、装配提示、源码文件等实际字段。指定变体不存在或出现 `variant_not_found` 时抛 `OBJECT_NOT_FOUND`，不把上游替换的近似变体当成目标；清单存在但 `buildable: false` 时仍如实返回该清单供判断。

未命中抛 `OBJECT_NOT_FOUND`，地址不合法抛 `OBJECT_INVALID_REF`。

### 3. `document` 对象

地址形式：`carbon-93145a0b@document=<关键词或 URL 编码查询>`，例如 `document=button`、`document=ai%20chat%20setup`。

- 输入：地址中的查询词，先尝试 URL 解码并规范化空白。
- 上游：`docs_search`，参数 `{ query, size: 10 }`。
- 输出：`{ type: "document", data: { query, results } }`，`results` 为上游文档命中数组，内嵌在对象 `data` 中；上游证据未给出稳定的单文档 ID，因此不生成指向单条文档的独立引用。无命中抛 `OBJECT_NOT_FOUND`。
- AI Chat 文档可沿用上游路由触发词查询，例如 `document=ai%20chat%20setup`；未加触发词的普通查询走上游默认文档索引。

## 上游工具与中间转换汇总

| 网关私有源 | 上游工具 | 用途 | 主要参数与转换 |
| --- | --- | --- | --- |
| `carbon_code_search` | `code_search` | 组件搜索、组件精确读取 | `{ query, size, filters }`；`react`→`React`、`web-components`→`Web Components`；组件读取使用 `filters.component_id` 与 `filters.component_type` |
| `carbon_docs_search` | `docs_search` | 文档查询页 | `{ query, size: 10 }`；地址查询词 URL 解码 |
| `carbon_get_charts` | `get_charts` | 图表示例清单 | `{ framework, chart_type, mode: "full", variant? }`；检测 `error`、`result.error`、`variant_not_found` |

所有调用经 `ctx.mcp.call` 只读执行。上游 MCP 结果优先取 `structuredContent`，否则取 `content` 中的文本并解析为 JSON；`isError` 或网络异常转为错误。错误文本包含未授权、登录、OAuth、IBMid、401 等特征时带 `OBJECT_AUTH_REQUIRED`，其余为 `UPSTREAM_ERROR`。对象读取抛错，搜索返回 `ok: false`。

未使用 `labs_search` 与 `code_audit`：材料未给出 `labs_search` 的完整参数/返回契约；`code_audit` 是代码校验而非业务对象读取。图标/象形图虽在覆盖说明中出现，但材料未给出可稳定定位的返回标识字段，故未暴露为对象，避免生成不可解析引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. `gateway.yaml` 已为三个上游工具分别绑定私有 MCP 源，并仅将其列入 `extensions.carbon-93145a0b.mcp_sources`；远端地址为 `https://mcp.carbondesignsystem.com/mcp`，传输类型为 `http`，超时 30 秒。
3. 按网关既有方式提供 `carbon-93145a0b` 扩展并加载搜索源；无需额外 npm 依赖或本地进程。

## 凭据与鉴权要求

Carbon MCP 为 IBM Cloud 托管服务。上游文档说明：客户端通过 IBMid 登录完成 OAuth；不支持 OAuth 发现的客户端可改用 token 与 session ID。使用前必须在网关/客户端侧完成该认证，否则上游工具调用会失败。

本扩展包不包含任何实际凭据，也没有硬编码认证请求头：所给材料只说明了凭据类型，未给出 token/session 的具体请求头名称或格式，因此 `gateway.yaml` 仅声明远端 URL，认证应由网关的 MCP 连接或外部认证流程注入。若未认证，读取对象会抛出带 `OBJECT_AUTH_REQUIRED` 或 `UPSTREAM_ERROR` 的错误。

## 未实测与限制说明

- 本环境未携带凭据、未对托管服务发起真实调用，因此三个对象示例与搜索运行时均未端到端实测；接口按仓库文档、Skill 协议与数据模型材料实现。
- `document` 是查询结果页对象，不是按稳定文档 ID 定位的单篇文档；同一查询命中多条时全部内嵌返回。
- 搜索只覆盖 `code_search` 的 React 与 Web Components 组件命中，不返回图表、文档、图标、象形图或 Carbon Labs 候选；这些内容需通过对应的明确地址读取（图表）或当前未暴露（图标、象形图、Labs）。
- 若上游 `code_search` / `docs_search` 的实际响应包裹字段与材料所述的 `results` 不一致，当前实现会将其视为空结果并报未找到或检索失败；需以真实响应再校准。
- `get_charts` 指定变体被上游替换时会拒绝返回近似项；默认变体由上游规则决定，并非由适配器擅取首项。
