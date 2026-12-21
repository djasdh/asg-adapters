# ELI5 Park 扩展包（eli5-park-adventures-5dd42fd5）

本扩展包把 ELI5 Park 的只读内容抽象为业务对象 `park`，并提供按关键词检索候选的能力。适配器只通过 `ctx.mcp.call` 访问上游，不写文件、不做跨对象组合、筛选、分析或导出。

## 业务输入与输出

### 对象读取：`resolve(address, {signal}, ctx)`

- 地址格式：`eli5-park-adventures-5dd42fd5@park=<id>`
- 业务输入：`<id>` 由地址直接提供，调用者不需要先获取内部 ID。
- 返回：`{ type: "park", data: <上游 park 对象> }`
- 失败错误码：
  - `OBJECT_INVALID_REF`：地址不是合法的 `park=<id>`。
  - `OBJECT_NOT_FOUND`：上游返回的空对象或未命中。
  - `OBJECT_AUTH_REQUIRED`：上游提示未授权或凭据不足。
  - `UPSTREAM_ERROR` / `UPSTREAM_INVALID`：上游调用失败或返回结构不可用。

### 搜索：`engine.runtime.search(query, options, ctx)`

- 业务输入：`query` 为关键词字符串；`options.recallLimit` 控制候选数量（默认 5）；`options.signal` 用于取消。
- 返回：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每个 `ref` 都符合 `park=<id>` 格式，可直接交给 `resolve`。
- 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 只返回候选，不预取 `park` 详情；候选的正文只收录标题和摘要/描述的压缩单行文本。

## 上游工具与中间转换

- 搜索：`gateway.yaml` 中把 `eli5_park_search` 绑定到上游原生工具 `search_parks`，参数为 `{ query, limit }`。
- 对象读取：把 `eli5_park_get` 绑定到上游原生工具 `get_park`，参数为 `{ id }`。
- 适配器侧转换：
  - 从 MCP 响应的 `structuredContent` 或 `content[].text`（JSON 或纯文本）中解析结果。
  - 搜索响应可能位于顶层数组或 `results`、`items`、`parks`、`adventures`、`data` 字段；候选 ID 从 `id`、`slug`、`park_id`、`key`、`ref` 或 URL 路径中提取。
  - 对象响应优先读取包裹字段 `park`、`item`、`result`、`data` 中的对象，否则使用响应本身。
  - 所有候选文本都压缩为单行，避免搜索结果被换行拆成多条。
- 不读取上游其他资源或工具；仍属于“关联对象/后续页”的内容由 Agent 在获得 `ref` 后自行决定是否调用。

## 部署

1. 将本目录作为 V1 扩展包挂载到网关，入口为 `index.mjs`。
2. 合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段，键名必须保持 `eli5-park-adventures-5dd42fd5`。
3. 上游传输使用远程 streamable HTTP：`https://www.eli5park.com/mcp/`，无需本地进程。
4. 重新加载网关后，使用 `park=science` 之类地址验证读取，并用 `engine` 的搜索示例查询验证候选。

## 凭据要求

- 上游注册信息只声明了公开的远程地址 `https://www.eli5park.com/mcp/`，未声明认证方式；本配置未添加任何认证头或凭据。
- 若实际部署时该端点要求鉴权，应通过网关环境变量注入请求头（例如在来源配置中使用 `env:NAME` 占位），不要在本仓库写入真实密钥；此时读取失败会被归类为 `OBJECT_AUTH_REQUIRED` 或上游错误。

## 未实测与需核对事项

- 任务证据只包含注册表元数据（远端地址、版本、仓库、网站和对象类型 `park`），未包含上游 `tools/list` 返回的完整工具清单与参数 Schema。
- 因此 `search_parks`、`get_park` 这两个上游原生工具名，以及 `{ query, limit }`、`{ id }` 的参数名，需要在部署前通过上游实际工具定义核对；若名称不同，只需调整 `gateway.yaml` 的 `tool` 绑定或 `index.mjs` 中的参数键，无需改变对外业务地址。
- 示例地址 `park=science` 与搜索查询 `why is the sky blue` 未做线上实测；若示例 ID 不存在，请以搜索返回的真实 `ref` 为准替换示例。
- 未验证上游分页、速率限制与具体字段命名；当前实现只做保守的字段兼容与错误归类，不预取额外页面。
