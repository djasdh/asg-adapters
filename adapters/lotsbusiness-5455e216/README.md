# LotsBusiness 单源适配器

适配器 ID：`lotsbusiness-5455e216`。平台与适配器身份分开：平台是 LotsBusiness 的远端 MCP 服务 `https://api.lots.business/mcp`，适配器身份只由本 ID 标识。

本适配器提供三个业务对象：`profile`（Google 商家资料状态）、`listing`（目录刊登指引）、`email`（商家邮箱状态）。未提供搜索能力，因为上游文档中的 `search_google_business_categories` 只搜索 Google 商家类别，不搜索企业对象，不能据此伪造企业搜索。

## 业务输入

所有对象都用企业名称定位，地址格式如下：

- `lotsbusiness-5455e216@profile=<企业名称>`
- `lotsbusiness-5455e216@listing=<企业名称>`
- `lotsbusiness-5455e216@email=<企业名称>`

`<企业名称>` 需要按 URL 组件编码，例如空格写成 `%20`。名称必须与当前账户内某家企业的名称在规范化后（去首尾空白、Unicode NFC、忽略大小写）完全一致：

- 找不到：抛出 `OBJECT_NOT_FOUND`
- 找到多个同名企业：抛出 `OBJECT_AMBIGUOUS`
- 地址格式错误：抛出 `OBJECT_INVALID_REF`

适配器不会取近似匹配的第一项，也不会要求调用者预先提供内部 `business_id`。

示例中的 `Acme%20Dental` 只表示格式，必须替换为账户内真实存在的企业名称。

## 业务输出

每次 `resolve` 读取一个对象，返回：

```js
{ type, data, links }
```

`data` 是上游读取结果的 JSON 对象并原样保留；如果上游返回顶层数组，则包装为 `{ items: [...] }`。`links` 给出同一企业的其他对象引用，不预取、不内联其他对象的数据。

### `profile`

读取指定企业的 Google 商家资料状态。返回上游 `get_google_business_profile_status` 的结构化结果，例如连接、资料或验证状态以实际响应为准。

### `listing`

读取指定企业所在国家与行业的目录刊登指引。返回上游 `business_directories(action: "list")` 的结果，包含可刊登目录及提交所需信息，具体字段以实际响应为准。

### `email`

读取指定企业的商家邮箱状态。返回上游 `business_email(action: "status")` 的结果。按上游文档，该能力通常要求企业已经上线；未上线时上游会返回错误，适配器会抛出 `OBJECT_UNAVAILABLE` 等错误，而不是伪造空状态。

## 上游工具与中间转换

| 适配器用途 | 网关源键 | 上游 MCP 工具 | 参数与转换 |
| --- | --- | --- | --- |
| 定位企业 | `lotsbusiness_list_businesses` | `list_my_businesses` | 无参数读取账户企业列表，取 `businesses`、`items` 或顶层数组；按企业名称精确匹配唯一项，提取 `business_id` 或 `id`。 |
| 读取资料 | `lotsbusiness_google_profile` | `get_google_business_profile_status` | 传入解析得到的 `business_id`。 |
| 读取目录指引 | `lotsbusiness_directories` | `business_directories` | 传入 `{ action: "list", business_id }`。 |
| 读取邮箱状态 | `lotsbusiness_email` | `business_email` | 传入 `{ action: "status", business_id }`。 |

响应解析优先使用 MCP 的 `structuredContent`，没有时解析文本内容中的 JSON。`isError` 响应会被转换为异常：包含认证、令牌或未授权语义时使用 `OBJECT_AUTH_REQUIRED`；包含 `BUSINESS_NOT_ACTIVE` 或 `NOT_LIVE` 时使用 `OBJECT_UNAVAILABLE`；其他为 `UPSTREAM_ERROR`。传输失败使用 `UPSTREAM_UNAVAILABLE`，响应不是合法 JSON 对象时使用 `UPSTREAM_INVALID_RESPONSE`。

## 部署

1. 将四个文件放到适配器包中，`asg-extension.json` 的 `id`、`gateway.yaml` 中 `extensions` 的键都必须保持为 `lotsbusiness-5455e216`。
2. 将 `gateway.yaml` 的 `search.sources`、`extensions` 片段合并进网关配置，并保留该适配器的四个私有源绑定。
3. 远端 MCP 地址固定为 `https://api.lots.business/mcp`，使用 Streamable HTTP，无本地进程依赖。
4. 让网关能够解析 `LOTSBUSINESS_API_KEY` 环境变量，或为支持 OAuth 的传输启用 OAuth 登录流程。

## 凭据要求

LotsBusiness 的读取需要账户认证，没有可用的无凭据公开读取示例。可选方式：

- OAuth：通过 `https://api.lots.business/.well-known/oauth-protected-resource` 发现并登录 LotsBusiness 账户。
- API Key：设置环境变量 `LOTSBUSINESS_API_KEY`，由网关以 `Authorization: Bearer <key>` 发送。不要把真实密钥写入仓库、README 或 `gateway.yaml`。

## 未实测说明

本包依据提供的 LotsBusiness 工具文档和 MCP 服务器元数据编写，未使用真实 LotsBusiness 凭据执行端到端读取。以下细节需在接入真实账户后确认：

- `list_my_businesses` 实际返回字段是否包含 `business_id` 或 `id`、`name`，以及是否受工作区选择影响。
- `get_google_business_profile_status`、`business_directories`、`business_email` 的当前参数 Schema 与错误文本。
- 网关对远端 OAuth 的支持方式，以及 `LOTSBUSINESS_API_KEY` 缺失时 `env:` 占位符的具体处理行为。

如果上游 Schema 发生变化，应以上游实时工具 Schema 为准调整解析，而不要猜测新字段或新工具。
