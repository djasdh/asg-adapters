# Shout About Us 适配器说明

## 身份与范围

- 适配器标识：`shout-about-us-e10be32b`
- 上游服务：`com.shoutaboutus.mcp/shout-about-us`，托管 MCP 地址为 `https://mcp.shoutaboutus.com/mcp`
- 上游版本依据：`server.json` 标注为 `1.0.1`
- 对外服务：仅注册 `api`、`review`、`comment` 三种对象，`provides` 为空，不提供搜索能力
- 所有上游访问均为只读；本包不调用发帖、删除、发送评价请求、提交移除请求、创建账号或发送权限邮件等写操作

平台身份与适配器身份分开：上游包名、服务地址属于 Shout About Us，`shout-about-us-e10be32b` 仅是本适配器在网关中的标识。

## 业务输入与输出

### `api`：当前 API 连接信息

- 地址：`shout-about-us-e10be32b@api=connection`
- 业务输入：无，只读取当前连接对应的公司、用户、角色和环境信息
- 上游工具：`get_connection_info`，参数为 `{}`
- 中间转换：优先读取 MCP 的 `structuredContent`，没有时将 `content[].text` 解析为 JSON；若响应包在 `connection` 或 `data` 字段内则取出该对象，并确认结果非空
- 输出：`{ type: "api", data: <连接信息对象> }`
- 真实示例：`shout-about-us-e10be32b@api=connection` 的地址格式可直接解析，但仍需有效 API 凭据才能成功读取
- 失败：认证错误抛出 `OBJECT_AUTH_REQUIRED`；空结果抛出 `OBJECT_NOT_FOUND`；工具错误抛出普通错误，不把错误文本包装成对象

### `review`：单条评价

- 地址：`shout-about-us-e10be32b@review=<review_id>`，其中 `<review_id>` 会先经过 URL 编码
- 业务输入：上游评价标识 `review_id`
- 上游工具：`get_review`，参数为 `{ review_id }`
- 中间转换：解析 MCP 结果后，依次从 `review`、`data.review`、`result.review`、`data`、`result` 或响应顶层查找含 `review_id` 或 `id` 的评价对象；找不到即停止
- 输出：`{ type: "review", data: <评价对象> }`，保留上游返回字段，不另行拼装评价内容
- 失败：地址非法抛出 `OBJECT_INVALID_REF`；上游未返回可识别的评价抛出 `OBJECT_NOT_FOUND`；认证错误抛出 `OBJECT_AUTH_REQUIRED`

### `comment`：评价下的已发布回复

- 地址：`shout-about-us-e10be32b@comment=<review_id>/<response_id>`，两个标识分别进行 URL 编码，用字面斜杠分隔
- 业务输入：`review_id` 与回复标识 `response_id`
- 上游工具：`get_review`，参数为 `{ review_id }`。材料中没有可独立按回复 ID 读取的上游工具，因此不假设存在 `get_comment` 一类接口
- 中间转换：先读取所属评价的完整 MCP 结果，再在响应顶层、`data`、`result` 及评价对象的 `responses`、`replies`、`comments` 数组中按 `response_id`、`id`、`comment_id` 或 `reply_id` 精确匹配；只有唯一匹配到指定 ID 时才返回该条回复
- 输出：`{ type: "comment", data: <回复对象>, links: { review: { ref: "shout-about-us-e10be32b@review=<review_id>", text: "所属评价" } } }`
- 不预取所属评价作为另一个对象；`links.review` 仅给出可再解析的引用
- 失败：地址非法抛出 `OBJECT_INVALID_REF`；评价或回复不存在、或响应中没有可匹配的回复数组时抛出 `OBJECT_NOT_FOUND`；认证错误抛出 `OBJECT_AUTH_REQUIRED`

## 上游工具绑定

| 网关源键 | 上游工具 | 用途 | 传输 |
| --- | --- | --- | --- |
| `shout_about_us_connection` | `get_connection_info` | 读取 `api` 对象 | Streamable HTTP |
| `shout_about_us_review` | `get_review` | 读取 `review`，并为 `comment` 提供内嵌回复数据 | Streamable HTTP |

两个源都标记为 `adapter_only: true`，只通过 `ctx.mcp.call` 调用；`extensions` 键严格使用适配器 ID `shout-about-us-e10be32b`。

## 搜索能力说明

本包没有声明 `provides: ["search"]`，也没有导出 `engine`。原因是现有材料只能证明 `list_reviews` 支持 `status`、`location_id`、`rating` 和日期等筛选，不能把任意查询词可靠地映射为评价搜索；文档检索 `search_docs` 与 `get_doc_page` 的参数、返回结构以及可寻址文档对象也未在材料中给出，无法在不猜测接口的前提下生成可解析引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交给 ASG 网关加载；`gateway.yaml` 片段合并到网关配置的 `search.sources` 与 `extensions` 下。
2. 为网关进程设置环境变量 `SHOUT_ABOUT_US_AUTHORIZATION`，其值必须是完整的请求头值：`Bearer <Shout About Us API key>`。不要把密钥写入 YAML 或源文件。
3. 免费沙箱密钥可使用样例数据；生产密钥来自 Shout About Us 控制台。接口要求 `Authorization` 请求头。
4. 默认环境为生产。若使用 pilot 密钥，上游要求额外发送 `X-SAU-Environment: development`；本片段未加入该可选请求头，需在部署时按网关支持方式追加，或者仅使用沙箱/生产密钥。
5. 读取类工具不需要预取内部 ID 之外的参数；调用方只需按对象地址提供 `review_id`，以及可选读取回复时提供 `response_id`。

## 凭据与安全

- 所有对象读取都需要 Shout About Us API 凭据；没有凭据时无法完成读取，上游认证错误会映射为 `OBJECT_AUTH_REQUIRED`。
- 本包不包含任何实际密钥、令牌或账号信息。
- 仅调用只读工具 `get_connection_info` 与 `get_review`；不执行任何发布、发送、删除或修改操作。
- 对象引用由调用者地址中的标识生成；不会伪造 ID，也不会把工具错误当成业务对象。

## 未实测情况与已知限制

- 本包未连接真实 Shout About Us MCP 服务进行联调，也未使用任何真实或沙箱凭据验证响应结构。
- 材料没有提供任何真实的 `review_id` 或 `response_id`，因此 manifest 中 `review`、`comment` 的 `examples` 使用明确的占位符 `REPLACE_WITH_REVIEW_ID`、`REPLACE_WITH_RESPONSE_ID`，而不是伪造真实 ID；部署后必须替换为实际存在的 ID 才能读取。它们的地址语法可解析，但占位符本身不能成功读取对象。
- `api=connection` 的地址格式和上游工具名有材料依据，但 `get_connection_info` 的返回字段未逐项实测，代码只做结构化读取和非空校验。
- `comment` 依赖 `get_review` 返回的回复位于 `responses`、`replies` 或 `comments` 数组之一。材料只说明存在已发布回复和 `response_id`，没有给出完整响应 Schema；若实际服务把回复放在其他字段或需要独立接口，该对象会返回 `OBJECT_NOT_FOUND`，需要依据真实响应调整。
- 未实现评价列表分页、统计、洞察、地点、回复草稿、发帖、删除、评价请求、移除请求、Webhook 或文档检索等上游能力；这些能力未作为本包已验证的业务对象提供。
- 错误分类依据上游返回的错误文本做保守识别；若上游以结构化错误码而非文本表示认证失败，可能需要按实际错误信封补充映射。
