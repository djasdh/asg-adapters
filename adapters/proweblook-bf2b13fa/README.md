# proweblook-bf2b13fa

ProWebLook 只读扩展，面向两个业务对象：`email`（邮箱实时验证结果）和 `search-result`（Google SERP 单条结果），并提供一个搜索入口。

## 对外业务能力

### 1. email 对象读取

- 业务输入：对象引用 `proweblook-bf2b13fa@email=<邮箱地址>`。
- 中间转换：
  - 解析并 URL 解码 `email=` 后的地址。
  - 校验地址包含本地部分和 `@` 后的域名部分。
  - 调用上游工具 `verify_email`，参数为 `{ "email": "<解码后的邮箱>" }`。
- 业务输出：`{ "type": "email", "data": <verify_email 返回的结构化结果> }`。
- 示例：`proweblook-bf2b13fa@email=test@example.com`。
- 错误：引用格式错误抛 `OBJECT_INVALID_REF`；上游鉴权失败抛 `OBJECT_AUTH_REQUIRED`；其他上游失败抛 `OBJECT_UPSTREAM_ERROR`。

### 2. search-result 对象读取

- 业务输入：对象引用 `proweblook-bf2b13fa@search-result=<URL编码的查询>:<从1开始的结果序号>`。
- 中间转换：
  - 解析查询词和从 1 开始的结果序号。
  - 调用上游工具 `google_serp`，参数为 `{ "query": "<解码后的查询词>" }`。
  - 从上游结构化结果中读取数组字段：`results`、`organic_results`、`items` 或 `serp_results`；如果数组位于 `data` 包装层下也会读取。
  - 按序号取出对应的单条结果。
- 业务输出：`{ "type": "search-result", "data": { "query": "...", "position": 1, "result": <上游单条结果对象> } }`。
- 示例：`proweblook-bf2b13fa@search-result=proweblook:1`。
- 说明：读取该对象会重新执行相同的 Google SERP 查询，因为上游工具没有按结果 ID 或 URL 单独读取结果的接口。序号基于本次查询返回列表；上游结果排序变化时，同一引用可能落到不同结果。序号超出本次返回数量时抛 `OBJECT_NOT_FOUND`。

### 3. 搜索入口

- 引擎标识：`gateway.search:proweblook-bf2b13fa`，`engine.name` 为 `proweblook-bf2b13fa`。
- 业务输入：查询字符串 `query`；运行时读取 `options.recallLimit` 控制候选数量，默认 10，最大 20。
- 中间转换：
  - 调用上游工具 `google_serp`，参数为 `{ "query": "<trim 后的查询词>" }`。
  - 使用与对象读取相同的数组提取规则获取 SERP 结果。
  - 每条候选生成对 `search-result` 对象的引用，引用中的序号从 1 开始。
  - 单行候选文本优先由 `title`、`link`、`snippet` 组成，兼容 `name`、`url`、`href`、`description`、`summary` 字段；空白统一折叠为空格，避免换行拆成多个候选。
- 业务输出：`{ "ok": true, "latencyMs": <毫秒>, "results": [{ "ref": "...", "text": "..." }] }`。
- 失败输出：`{ "ok": false, "latencyMs": <毫秒>, "error": { "kind": "api", "message": "失败原因" } }`。

## 使用的上游工具

- `verify_email`：邮箱实时验证，对应 `email` 对象读取。
- `google_serp`：实时结构化 Google SERP，对应搜索入口和 `search-result` 对象读取。

未将上游其余工具逐个暴露为业务能力；任务所需对象之外的抓取、审计、电话、WhatsApp、黑名单等能力不在本包范围内。

## 部署与凭据

- 上游地址：`https://mcp.proweblook.com/mcp`，使用 Streamable HTTP 远程传输。
- 必需环境变量：`PROWEBLOOK_API_KEY`，由部署环境注入 ProWebLook API Key。
- 网关配置将密钥以 `X-API-KEY: env:PROWEBLOOK_API_KEY` 发送；这是注册表 `server.json` 中声明的请求头。不要把实际密钥写入仓库或 YAML。
- `extensions` 的键严格为 `proweblook-bf2b13fa`，并绑定 `search.sources` 中两个私有 MCP 源实例。
- 两个工具都需要有效凭据；ProWebLook 文档提到可注册获取免费额度 API Key，但未发现无需凭据即可读取这 19 个工具的公开路径。本包未提供无凭据示例。

## 未实测与实现依据

- 本次交付未执行线上调用，未实际验证任何 ProWebLook API Key、账号额度或网络连通性。
- 任务节选只给出了工具名称和一行描述，未附 `verify_email`、`google_serp` 的完整输入/输出 JSON Schema。实现依据文档中的工具用途使用业务字段 `email` 和 `query`；结果数组和标题/链接/摘要字段名采用了有限兼容提取。若上游实际 Schema 或字段名不同，需要按真实工具 Schema 调整。
- `search-result` 的按序号重新查询方式会再次消耗 SERP 查询额度，并可能受结果排序变化影响；这是在上游没有独立结果读取工具的前提下，为保持“已知 ref 可冷启动读取”所做的转换。
- `verify_email` 的返回内容原样作为 `email` 对象数据返回，未对验证结论字段做二次推断或改写。
