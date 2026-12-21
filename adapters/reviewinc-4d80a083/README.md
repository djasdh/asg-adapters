# ReviewInc 适配器（reviewinc-4d80a083）

本适配器对接 ReviewInc 官方托管 MCP 服务，只读访问已授权公司的地点和评价。适配器身份是 `reviewinc-4d80a083`，上游平台身份是 ReviewInc。

## 上游与地址

- 上游服务：`com.reviewinc/reviewinc`，文档仓库 `LMP-Software/reviewinc-mcp`
- 固定版本：`1.0.1`
- 上游地址：`https://mcp.reviewinc.com/mcp`（Streamable HTTP）
- 证据版本：`7676fa0d0f59cf457aa683c3f6c336194d1c6396`
- 产品主页：`https://reviewinc.com`
- 适配器只调用 `get_locations` 和 `get_reviews`，不调用任何写工具。

## 对象与调用链

| 对象 | 地址格式 | 上游读取方式 |
|---|---|---|
| `location` | `reviewinc-4d80a083@location=<id>` | 调用 `get_locations`，在返回列表中按地点 ID 匹配 |
| `review` | `reviewinc-4d80a083@review=<id>` | 调用 `get_reviews`，在返回列表中按评价 ID 匹配 |

地点和评价记录按上游返回原样放入 `data`，不重命名字段。ID 从上游记录的 `id`、`locationId`、`location_id`、`reviewId`、`review_id`、`uuid`、`_id` 等常见字段中读取；如果上游改用其他字段名，需要根据实际响应调整。记录不存在时返回 `OBJECT_NOT_FOUND`，地址格式不合法时返回 `OBJECT_INVALID_REF`。

由于缺少未登录状态下可验证的真实 ID，manifest 中的 `LOCATION_ID` 和 `REVIEW_ID` 是明确的格式占位符，不是伪造的业务 ID。实际使用时，请以 `get_locations` 或 `get_reviews` 返回的 ID 替换；搜索结果的 `ref` 也会使用真实 ID。

## 搜索

搜索入口为 `gateway.search:reviewinc-4d80a083`。它读取地点和评价列表，将每条记录的 JSON 文本转为小写后，要求查询中的每个关键词都作为子串出现；多个关键词是“且”关系，不做分词同义词、模糊匹配、日期筛选或语义检索。`recallLimit` 默认 10，最大 50，每条结果文本压缩为单行并截断到 500 字符。

搜索可以返回真实的 `reviewinc-4d80a083@location=...` 或 `reviewinc-4d80a083@review=...` 引用。上游授权失败时返回 `{ok:false,error:{kind:"auth",...}}`，其他上游错误返回 `kind:"api"`。

## 凭据与授权要求

上游要求 ReviewInc 用户账号通过 OAuth 2.1 登录，没有 API Key。账号还需要所属公司开通 API 访问和公开评价监控；仅 SSO 登录的公司、仅看板用户或受标签限制的用户目前不受上游支持。连接时只勾选读取权限即可。

仓库和 `gateway.yaml` 不保存任何实际凭据，也没有可用的静态令牌。网关必须已经持有经 ReviewInc OAuth 授权的 Streamable HTTP 会话，或者由部署环境在网关侧完成授权和会话注入；适配器自身不实现 OAuth 跳转。未授权或令牌失效时，上游错误会映射为 `OBJECT_AUTH_REQUIRED` 或搜索的 `auth` 错误。

## 部署

1. 在 ASG 中加载 `asg-extension.json`、`index.mjs` 和 `gateway.yaml`。
2. 网关为 `gateway.yaml` 中的两个 MCP 源建立到 `https://mcp.reviewinc.com/mcp` 的连接，超时 30 秒。
3. 确认网关的 ReviewInc 会话已经完成 OAuth 授权，并只能访问被授权的公司。
4. 通过搜索获取真实 ID 后，再使用对象地址解析地点或评价。

## 未实测与能力边界

- 未使用任何 ReviewInc 凭据，也没有实际发起上游调用；OAuth 流程、网关对 Streamable HTTP 会话的支持、返回字段名和默认条数均未实测。
- 上游工具参数 Schema 未在证据中提供。`get_locations` 按无参数列表读取，`get_reviews` 按无参数默认列表读取；没有猜测过滤参数、分页参数或排序参数。
- `get_reviews` 的默认结果可能不包含较早评价；只有出现在该次上游返回中的评价才能通过本适配器解析。
- `get_location_metrics` 需要地点参数，但证据没有给出参数名和数据结构，因此没有声明 `metric` 对象，也没有调用该工具。`get_review_summary`、`get_review_statistics` 同样没有可验证的参数 Schema，未纳入适配器。
- 搜索仅在当前读取到的地点和评价列表中做客户端字面匹配；默认列表之外的数据、需要服务端过滤的数据以及分页数据均不可见。
- 适配器只读；没有实现 `upload_contact`、`pull_review_request`、`upload_notify_contact`、`set_notify_contact_stage`、`upload_feedback` 等写操作。
