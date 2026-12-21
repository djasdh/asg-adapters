# com-prominara-prominara-f42a3c30

Prominara GEO 平台的单源适配器。当前只暴露证据能够确认的“工作区品牌站点”能力：搜索站点、按地址冷启动读取单个站点、读取站点引用集合。没有把上游工具逐个包装成业务能力。

## 上游依据

- 上游 MCP：`com.prominara/prominara`，远程 Streamable HTTP 地址为 `https://mcp.prominara.com`。
- 唯一使用的原生工具：`prominara_list_sites`。
- 文档描述：列出当前工作区中的品牌，包括域名、最新审计分数和跟踪的提示词数量。
- 认证：OAuth 2.1，动态客户端注册，不使用 API Key；需要 Prominara 账号并在授权页授予 `read` 权限。

## 业务输入与输出

### 搜索：`gateway.search:prominara`

- 业务输入：`query` 为查询文本；`options.recallLimit` 为返回候选上限；`options.signal` 为取消信号。
- 上游访问：调用一次 `prominara_list_sites`，参数为 `{}`。
- 中间转换：读取上游返回的站点数组，在适配器内按查询词做不区分大小写的字段匹配和简单计数排序；不调用其他工具，也不预取关联数据。
- 业务输出：`results` 数组，每项为 `{ ref, text }`。`ref` 是可直接解析的 `site` 地址，`text` 是单行站点标题与原始字段摘要。失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

### 对象读取：`site`

- 地址：`com-prominara-prominara-f42a3c30@site=<地址键>`。
- 地址键：上游站点对象中的 `id`、`site_id`、`siteId`、`domain` 或 `slug`，不要求调用者先取得内部 ID。
- 上游访问：调用一次 `prominara_list_sites`，参数为 `{}`，然后按上述字段精确匹配唯一站点。
- 业务输出：`type: "site"`，`data` 为上游返回的该站点对象；`links["site-list"]` 指向全部站点集合。找不到时抛出 `OBJECT_NOT_FOUND`，地址格式错误时抛出 `OBJECT_INVALID_REF`，认证失败类上游错误映射为 `OBJECT_AUTH_REQUIRED`。
- 不依赖之前的搜索、工具列表、会话或对话状态。

### 集合读取：`site-list`

- 地址：`com-prominara-prominara-f42a3c30@sites=all`。
- 上游访问：调用一次 `prominara_list_sites`，参数为 `{}`。
- 中间转换：把上游站点数组转换为引用记录数组，每个可解析站点生成一个 `site` 引用和标题；不内嵌完整站点对象。
- 业务输出：`type: "site-list"`，`data.items` 为 `{ ref, text }` 数组。上游当前没有证据表明需要分页，因此不生成 `next` 或 `prev`。

## 上游响应解析

- 优先读取 MCP 响应的 `structuredContent`；不存在时解析 `content` 中的文本 JSON。
- 接受顶层数组，或在 `sites`、`items`、`results`、`data` 字段下找到的第一个数组。
- `isError`、空内容、非 JSON 内容或找不到站点数组都会作为上游错误处理，不会把错误响应当作业务对象。
- 站点引用只在上游记录实际含上述地址字段时生成，避免伪造 ID。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展包。
2. 在支持远程 HTTP MCP 和 OAuth 的网关中加载 `gateway.yaml`。
3. 确保网关能为 `https://mcp.prominara.com` 完成 OAuth 2.1 动态客户端注册、用户登录和授权同意；授权范围至少包含 `read`。
4. `extensions` 键严格使用适配器 ID `com-prominara-prominara-f42a3c30`，`mcp_sources` 只绑定一个私有只读工具来源 `prominara_list_sites`。

## 凭据要求

- 必须使用 Prominara 账号完成 OAuth 授权；匿名请求不能读取工作区数据。
- 本包不包含任何实际凭据、API Key、访问令牌或 Cookie。
- `gateway.yaml` 只配置远端 URL，没有静态认证头，因为上游使用动态 OAuth，而不是文档给出的静态密钥。若部署环境的网关不能托管 OAuth 会话，则本适配器无法成功读取，需要先在网关侧实现授权。
- 文档没有提供用环境变量静态传递 OAuth 访问令牌的方式，因此未添加 `env:` 占位头。

## 未实测与限制

- 未获得可用凭据，未对真实 Prominara 工作区执行端到端读取；所有示例地址只表示格式和定位规则。
- 材料没有提供 `prominara_list_sites` 的 JSON Schema 或样例响应。当前实现依据文档“列出工作区品牌”判断该工具可以不带参数调用，并对常见响应外壳做了兼容；如果上游要求未文档化的参数或使用不同字段名，需要按真实 Schema 修正。
- `site=prominara.com` 示例来自上游文档中的示例域名，不能保证任意授权工作区都包含该站点；实际使用时可通过搜索取得当前账号内的真实 `site` 引用。
- 未暴露 `answer`、`citation` 对象。虽然文档提到 `prominara_get_answers` 和 `prominara_sources`，但节选没有给出这两个工具的输入 Schema、对象标识或分页结构，无法在不猜测参数的情况下实现冷启动定位。
- `music-track` 与本 GEO 上游没有可查证关系，未实现。
- 写入类工具、建议问题、可见性总览、任务和测量结果未在本次能力范围内实现。
