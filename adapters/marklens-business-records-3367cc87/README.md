# MarkLens 企业记录适配器

- 适配器 ID：`marklens-business-records-3367cc87`
- 上游：MarkLens: business records，仓库 `ss1304/marklens-mcp`
- 上游地址：`https://marklens.ai/api/mcp`，协议为 Streamable HTTP 的 MCP 服务
- 上游版本：`1.0.0`（登记修订 `198f8d11169e0cf3f1bb72ba4dbb75328e3b9e2f`）
- 启动方式：ASG 以远端 HTTP MCP 连接，不需要在本地启动上游进程

## 凭据要求

上游 README 明确说明无需登录、无需 API Key，因此 `gateway.yaml` 未配置任何请求头或密钥。若上游今后改为需要鉴权，只应在网关中使用 `env:变量名` 占位，不要把实际凭据写入仓库或本文档。

## 业务对象

| 对象 | 上游工具 | 说明 | 示例引用 |
|---|---|---|---|
| `profile` | `get_verified_profile` | 企业公开发布的资料：角色、所在地、简介、资质、专长和链接 | `marklens-business-records-3367cc87@profile=marklens.ai` |
| `price` | `get_live_pricing` | 企业公开发布的价格；上游表示未发布时返回说明性 `note` | `marklens-business-records-3367cc87@price=marklens.ai` |
| `answer` | `get_verified_answers` | 企业公开发布的常见问题与回答 | `marklens-business-records-3367cc87@answer=marklens.ai` |

`marklens.ai` 是上游 README 明确给出的可查询企业站点。引用也接受上游返回的 `record_id`。

三个对象都会返回顶层 `links`，互相指向同一企业的另外两个对象，便于从任一对象继续读取。`price` 和 `answer` 也可通过资料对象上的链接冷启动读取。

## 地址与定位规则

- 引用形如 `<适配器ID>@<type>=<企业网站、名称或 record_id>`。
- 解析时先区分网站类标识：包含点号、斜杠或空白时，先用 `find_business_record` 定位 `record_id`，再调用对应读取工具。
- 其他标识先按 `record_id` 直接读取；若上游返回工具错误，再用 `find_business_record` 作为名称回退定位。
- `find_business_record` 返回多条时使用第一条；没有匹配时抛出 `OBJECT_NOT_FOUND`，地址格式错误抛出 `OBJECT_INVALID_REF`。
- 上游响应兼容 `structuredContent`、JSON 文本和纯文本说明；价格或问答为纯文本时放入 `note`，数组结果放入 `items`。

## 搜索

提供 `gateway.search:marklens-business-records-3367cc87`。搜索调用 `find_business_record`，把匹配企业映射为 `profile` 引用，单行文本包含 `record_id` 及上游返回的可用字段。搜索只负责定位企业，价格和问答通过结果资料对象上的链接继续读取。上游最多返回 5 条记录，适配器接受 `recallLimit` 并限制在 20 以内。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并到 ASG 网关配置。
3. 四个原生工具分别绑定为独立 MCP 源，全部列入该扩展的 `mcp_sources`。
4. 不需要设置环境变量或凭据；通过可访问 `https://marklens.ai/api/mcp` 的网络启动网关。

## 未实测与限制

- 本次交付未连接真实上游进行端到端实测，无法确认线上响应字段的完整细节。
- 依据上游 README，搜索入参使用 `query`，三个读取工具使用 `record_id`；若线上 MCP Schema 使用其他入参名，需要按实际 Schema 调整调用参数。
- 搜索仅覆盖上游已发布且可被 `find_business_record` 返回的企业记录，不保证覆盖所有企业。
- 上游返回“未发布价格”等纯文本说明属于正常业务结果，不视为工具错误；工具错误不会被包装成业务对象。
