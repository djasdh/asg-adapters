# sugra-eaa8707c：Sugra 数据目录与宏观数据适配器

## 概述

本扩展包把 Sugra MCP 暴露为两类业务对象：

- `api`：Sugra 上游目录中的一个 API 操作说明。
- `macro-data`：按指定上游操作和参数读取的一份宏观/目录数据结果。

另提供目录搜索能力：一次查询返回若干 `api` 候选，每个候选都带有可直接冷启动读取的 `ref`。搜索只调用目录检索，不预取候选详情；候选详情由调用方按需通过 `links` 或 `ref` 读取。

适配器只通过 `ctx.mcp.call` 只读调用上游，不依赖会话、对话、工具列表或之前的搜索结果。所有调用都绑定到网关的私有 `mcp_sources`，不会把上游工具逐个暴露成业务能力。

## 业务输入与输出

### 搜索：Sugra 数据目录

- 业务输入：`query`（必填查询词）；`options.recallLimit`（可选，默认 10，最大截断到 50）。
- 上游工具：`search_endpoints`。
- 中间转换：将查询词作为 `query` 调用上游；从响应中提取候选数组，识别 `operation_id` 等标识字段，生成 `sugra-eaa8707c@api=<operation_id>` 形式的 `ref` 和单行 `text`。搜索响应中的常见容器键（`results`、`endpoints`、`matches`、`items`、`hits`、`tools`、`data`、`candidates`、`response`）会被兼容读取。
- 业务输出：成功时为 `{ok: true, latencyMs, results: [{ref, text}]}`；失败时为 `{ok: false, latencyMs, error: {kind: "api", message}}`。不会返回多行文本拆出的伪候选。

### 对象 `api`

- 地址格式：`sugra-eaa8707c@api=<operation_id>`。
- 业务输入：一个合法的 `operation_id`；适配器会去掉适配器前缀并解码，校验字符范围。
- 上游工具：`describe_endpoint`，参数为 `{operation_id}`。
- 中间转换：仅做地址解析、URL 解码和合法性校验；不拼接、不猜测上游字段，响应原样作为 `data`。
- 业务输出：`{type: "api", data}`，其中 `data` 是上游 `describe_endpoint` 的返回对象。该对象通常给出操作说明和参数表，供调用方决定后续查询参数。
- 示例：
  - `sugra-eaa8707c@api=macro_country_profile`
  - `sugra-eaa8707c@api=macro_multi`

### 对象 `macro-data`

- 地址格式：`sugra-eaa8707c@macro-data=<operation_id>?<param>=<value>&...`。
- 业务输入：
  - `operation_id`：上游目录操作标识。
  - 查询参数：按 URL 查询串写在 `?` 后；适配器使用 `URLSearchParams` 解码键和值，把整数/小数字面量转为 `Number`，把 `true`/`false` 转为布尔值，其余保持字符串。
- 上游工具：`call_endpoint`，参数为 `{operation_id, params}`。
- 中间转换：解析 `operation_id` 与查询串，将查询串转换为上游所需的 `params` 对象；不额外推断或补全未提供的参数。
- 业务输出：`{type: "macro-data", data, links: {api: {ref, text}}}`。`data` 是上游 `call_endpoint` 的返回对象；`links.api` 指向同一 `operation_id` 的 `api` 说明对象，不预先读取该说明。
- 示例：
  - `sugra-eaa8707c@macro-data=macro_country_profile?country=US`
  - `sugra-eaa8707c@macro-data=macro_multi?series=us%2Fcpi%2Cus%2Fcore-cpi&transform=yoy_pct&last_n=13`

### 未暴露的对象类型说明

上游证据中出现了 `get_latest_news`、`search_news`、`search_global_news_articles` 等新闻工具名称，但没有给出它们完整的输入 Schema 和稳定的目录 `operation_id`。为避免猜测参数或把工具错误当成新闻对象，本版本不声明 `news` 对象。调用方可以先用目录搜索查询 `latest news` 等词，得到新闻相关操作的 `api` 候选，再读取该 `api` 对象确认参数后再决定如何调用。

## 上游工具绑定

`gateway.yaml` 中的 `search.sources` 绑定三个私有 MCP 源：

| 私有源 | 上游工具 | 用途 |
| --- | --- | --- |
| `sugra_search_endpoints` | `search_endpoints` | 目录搜索，生成 `api` 候选 |
| `sugra_describe_endpoint` | `describe_endpoint` | 读取 `api` 操作说明 |
| `sugra_call_endpoint` | `call_endpoint` | 读取 `macro-data` 数据结果 |

`extensions.sugra-eaa8707c.mcp_sources` 列出上述三个源，键名与 manifest 的 `adapterId` 保持一致。

## 部署与凭据要求

- 上游地址：`https://mcp.sugra.ai/mcp`（Sugra 托管的 Streamable HTTP MCP 端点）。
- 所有三个源都通过 HTTP 传输访问同一托管端点，使用 `Authorization` 请求头。
- `gateway.yaml` 只使用环境变量占位：
  - 环境变量名：`SUGRA_MCP_AUTHORIZATION`
  - 变量值应为完整的 Bearer 头值，格式为 `Bearer <你的 sugro_ API key>`。
- 托管端点对 `tools/call` 要求认证；未携带有效 API key 时，上游会返回认证错误，适配器会将其归类为 `OBJECT_AUTH_REQUIRED`。API key 可在 Sugra 控制台申请，本文不包含任何真实凭据。
- 部署时将本扩展包目录放入 ASG 扩展目录，确保 `gateway.yaml` 被网关加载，并在进程环境中设置 `SUGRA_MCP_AUTHORIZATION`。若使用本地 stdio 方式启动 PyPI 包 `sugra-api-mcp@0.14.1`，可改用 `SUGRA_API_KEY` 环境变量，但本包未实测该启动方式，因此 `gateway.yaml` 固定采用已由上游文档确认的远程 HTTP 方式。

## 错误处理

- 地址类型或 `operation_id` 不合法：抛出带 `OBJECT_INVALID_REF` 的错误。
- 上游错误或认证失败：按错误文本归类为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`。
- 搜索能力不抛出未捕获异常，统一返回 `{ok: false, latencyMs, error: {kind: "api", message}}`。
- 对象读取把上游 `describe_endpoint` / `call_endpoint` 的返回作为 `data` 原样传递；如果上游以 `isError` 或带 `error` 字段的对象报错，适配器会抛出错误而不是把它当作数据返回。

## 未实测情况

- 本包未在联网环境中实际调用 `https://mcp.sugra.ai/mcp`，未使用真实 API key 验证。
- `search_endpoints` 的完整响应 Schema 未在提供的材料中给出；适配器采用兼容数组提取的方式读取候选，若上游返回的容器字段不在兼容列表中，搜索可能返回空候选，需要以真实响应校准。
- `describe_endpoint` 和 `call_endpoint` 的具体响应字段未在材料中完整给出；适配器不解析其业务字段，只做错误检查和原样透传。
- `macro_country_profile`、`macro_multi` 及其示例参数来自上游文档/提示词中的 operation_id 与参数名证据，但示例结果未在本环境实测。
- 未声明 `news` 对象的原因见上文。
