# BerthTime 海运运单适配器

## 身份与上游

- 适配器 ID：`berthtime-cfe1e58e`
- 上游平台：BerthTime（`com.berthtime/berthtime`，仓库 `berthtime/berthtime-mcp`）
- 上游地址：`https://berthtime.com/api/v1/mcp`
- 传输方式：Streamable HTTP（MCP）
- 上游版本：`1.0.4`，材料对应修订 `6d11dad53e82e74b91405327acb4bb3473de0e75`

适配器 ID 是本插件在网关中的身份，不代表上游平台；所有业务数据仍来自 BerthTime。

## 提供的对象

### `berthtime-cfe1e58e@shipment=<运单ID>`

读取一条 BerthTime 运单。解析时直接调用上游只读工具 `get_shipment`，将返回的运单对象作为 `data`，类型为 `shipment`。

运单 ID 需使用 BerthTime 实际返回的 ID。清单中的 UUID 仅示范地址格式，不是真实运单。

### `berthtime-cfe1e58e@shipments=<视图>`

读取当前凭据可见的运单集合，支持以下视图：

| 视图 | 上游只读工具 |
|---|---|
| `all` | `list_shipments` |
| `arriving` | `list_arriving_shipments` |
| `delayed` | `list_delayed_shipments` |
| `shared` | `list_shared_shipments` |

集合返回 `data.items`，每项是 `{ ref, text }`，其中 `ref` 指向可独立解析的 `shipment` 对象。上游列表项必须带有 `id`、`shipment_id`、`shipmentId` 或 `uuid` 之一，否则不会生成虚假引用；若整个列表都没有可用 ID，则返回错误。

## 凭据要求

上游需要 BerthTime 账号，并只读取该账号有权访问的公司与运单。当前网关配置使用 API Key 方式：

1. 在 BerthTime 的 Settings → API keys 创建只读 API Key。
2. 将环境变量 `BERTHTIME_AUTHORIZATION` 设置为完整请求头值，例如 `Bearer <你的只读 API Key>`。
3. 将环境变量注入网关进程后启动或重启网关。

不要在仓库或配置中写入实际密钥。OAuth 2.1 登录流程需要在支持交互式授权的 MCP 客户端中完成，本片段未配置 OAuth；若需 OAuth，请由部署平台提供令牌并替换请求头来源。

上游说明的限额为每个 API Key 或令牌每分钟 120 次、每小时 600 次，且与 REST API 共享。所有绑定均为只读工具，未绑定跟踪、修改、分享链接、归档等写操作。

## 部署

将本目录的 `index.mjs`、`asg-extension.json` 与 `gateway.yaml` 片段合并到 ASG 网关部署中，并确保环境变量 `BERTHTIME_AUTHORIZATION` 已注入。上游是托管服务，无需本地安装或运行 BerthTime 服务。

## 未包含的能力

- 未提供搜索入口：材料没有给出可验证的查询工具及查询参数，只有列表与单条读取工具。
- 未提供 `music-track` 对象：该名称出现在注册表对象列表中，但与 BerthTime 的海运业务及 README 描述无关，材料中没有对应接口证据。
- 未单独提供 `container` 或 `event` 对象：材料没有给出按容器或事件独立读取的工具；事件如出现在 `get_shipment` 的返回中，会保留在运单对象内。
- 未实现分页：材料未给出列表分页游标或分页参数。

## 未实测情况

本适配器未连接真实 BerthTime 服务进行联调。以下细节仅能依据工具名称和 README 推断，部署后应以真实 MCP Schema 与响应为准：

- `get_shipment` 的入参名按 `id` 传入；材料未展示其完整输入 Schema。
- `list_*` 工具的返回包装结构未知；实现兼容数组、`shipments`、`items`、`results`、`data`、`records` 等常见包装，并在 `structuredContent` 缺失时解析文本 JSON。
- 列表是否分页、默认返回数量及运单 ID 的准确字段名未在材料中说明。
- 认证失败与未找到错误通过上游错误文本识别；若上游返回不同文案，错误码可能退化为普通上游错误。
