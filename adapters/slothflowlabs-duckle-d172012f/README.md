# slothflowlabs-duckle-d172012f

## 身份与范围

- 适配器 ID：`slothflowlabs-duckle-d172012f`。
- 上游平台/项目：`slothflowlabs/duckle`（Duckle，基于 DuckDB 的 ETL/ELT 管道工具）。
- 上游接入方式：`duckle-mcp`，通过 MCP stdio 暴露工具。
- 适配器身份与上游平台身份分开：业务引用统一使用 `slothflowlabs-duckle-d172012f@component=<componentId>`。

本适配器只暴露可由上游只读工具查证的 Duckle 组件目录能力：

1. 搜索组件目录，返回候选组件引用。
2. 按组件 ID 读取单个组件的属性与端口 Schema。

任务元数据中的 `objects: ["user"]` 没有对应的上游用户工具或用户模型，因此未伪造 `user` 对象。上游的 `read_pipeline`、`list_pipelines` 等工具面向本机工作区路径，缺少可保证存在的固定示例路径，也未包装为本适配器对象。

## 业务输入与输出

### 1. 搜索能力

- 引擎 ID：`gateway.search:slothflowlabs-duckle-d172012f`
- 引擎名称：`slothflowlabs-duckle-d172012f`
- 分组：`gateway.search`
- 输入：
  - `query`：必填，非空字符串，用于组件 ID、标签或摘要中的关键词搜索。
  - `options.recallLimit`：可选，返回数量上限；适配器默认 20，最多 50。
  - `options.signal`：可选，用于协作式取消；取消时返回失败结果。
- 输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 每个 `ref` 均为 `slothflowlabs-duckle-d172012f@component=<componentId>`，可直接交给 `resolve` 读取。
- `text` 被压成单行，包含组件 ID、可用的标签/名称、类型和摘要，不包含换行。

### 2. 组件对象

- 对象类型：`component`
- 地址格式：`slothflowlabs-duckle-d172012f@component=<componentId>`
- 示例：`slothflowlabs-duckle-d172012f@component=src.csv`
- 输入：地址中的 `<componentId>`。调用者不需要先取得任何内部 ID。
- 成功输出：`{ type: "component", data }`，其中 `data` 是上游 `get_component_schema` 返回的组件 Schema 对象。
- 如果上游返回对象顶层没有 `id`，适配器补入请求使用的 `id`，以保证对象可识别；其余字段保持上游原样。
- 错误：
  - 地址格式不合法：错误码 `OBJECT_INVALID_REF`。
  - 上游工具返回 `isError: true`：错误码 `OBJECT_NOT_FOUND`。
  - 上游返回内容不是对象或无法解析为 JSON：错误码 `OBJECT_INVALID_RESPONSE`。
  - 读取被取消：错误码 `OBJECT_ABORTED`。

本适配器不预取关联对象，也不返回 `links`；组件目录和 Schema 之间没有已查证的额外关联对象。

## 使用的上游工具与中间转换

| 适配器能力 | 上游工具 | 上游参数 | 中间转换 |
| --- | --- | --- | --- |
| 搜索 | `list_components` | `{ query }` | 解析 MCP 返回的 `structuredContent` 或文本 JSON；兼容数组，或 `components` / `items` / `results` 数组；从条目的 `id`（也兼容 `componentId`、`component_id`）生成引用；压成单行文本并按 `recallLimit` 截断。 |
| 读取组件 | `get_component_schema` | `{ componentId }` | 校验地址并提取组件 ID；解析 MCP 返回的 JSON；拒绝非对象响应；必要时补入顶层 `id`。 |

上游 `list_components` 的 `query` 为不区分大小写的子串匹配，作用于组件 ID、标签或摘要。适配器不自行拼造组件 ID，只对上游实际返回的条目生成引用；ID 不能安全放入引用格式的条目会被过滤。`structuredContent` 存在时优先使用，否则读取第一个/全部文本内容块中的 JSON 文本。

## 部署说明

- `gateway.yaml` 为两个原生工具分别绑定了私有的 `adapter_only` MCP 实例，并全部列入 `extensions.slothflowlabs-duckle-d172012f.mcp_sources`。
- 上游启动命令基于 Duckle 官方文档中的 `uvx duckle mcp`，此处固定为 `uvx --from duckle==0.9.2 duckle mcp`。运行环境需要可用的 `uv`/`uvx`、Python 运行时，以及首次下载或缓存中的 `duckle==0.9.2`。
- 运行时不需要额外 npm 依赖；`index.mjs` 是无依赖的单文件 ESM。
- 目录与 Schema 工具不要求 DuckDB 可执行文件或外部数据库；它们读取 MCP 服务内置的组件目录。

## 凭据要求

- 本适配器只调用 `list_components` 和 `get_component_schema`，不需要 Duckle 工作区、数据库、云服务或 API 密钥。
- `gateway.yaml` 和本文件不包含任何真实凭据。
- 上游其他需要数据源凭据或 DuckDB 二进制的工具（如 `run_pipeline`、`inspect_source`、`schema_drift`）未暴露，因此不会因这些能力引入凭据要求。

## 未实测情况

- 本次实现依据仓库中的 `crates/duckle-mcp/src/tools.rs` 工具描述、`packaging/pypi/README.md` 的安装与 MCP 启动说明，以及 `packaging/pypi/pyproject.toml` 的版本信息完成；未连接真实 `duckle-mcp` 进程做端到端运行验证。
- 上游返回体的精确字段结构在提供的节选中没有完整展示，因此搜索解析对数组、`components`、`items`、`results` 及对象内 `id` 字段做了兼容；若真实版本使用其他包装字段或不同的组件标识字段，搜索可能返回空结果，需要在真实 MCP 上复核。
- `get_component_schema` 被假定返回单个 JSON 对象；若真实返回带有额外顶层包装但仍是对象，适配器会原样返回该对象并补入 `id`；若是数组或非对象，会按 `OBJECT_INVALID_RESPONSE` 报错。
- `uvx --from duckle==0.9.2 duckle mcp` 的首次冷启动依赖网络或本地 uv 缓存，未在本环境验证包下载与启动耗时。
- 示例 `src.csv` 来自上游工具说明中的组件 ID 示例，但未实际调用验证其当前返回内容。
- `options.signal` 只做协作式取消检查；实际中断上游子进程或网络请求的能力取决于网关的 `ctx.mcp.call` 实现，未实测。
