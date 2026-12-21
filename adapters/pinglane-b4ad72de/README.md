# pinglane-b4ad72de

PingLane 的只读 ASG 单源适配器，面向已安装 PingLane 并已授权 MCP 访问的 Shopify 店铺。平台身份与适配器身份分开：上游是 `https://mcp.pinglane.com/mcp`，适配器标识为 `pinglane-b4ad72de`，所有对象地址都以该标识开头。

## 提供的业务能力

本适配器只暴露三个只读业务对象，不把上游的创建、修改、删除、发送、取消、重发等工具逐个搬运为业务能力。

| 对象类型 | 业务含义 | 地址格式 | 上游工具 |
| --- | --- | --- | --- |
| `notification` | 一次性的 PingLane 推送通知，即 campaign，可读取状态、内容、受众、时间和效果数据 | `pinglane-b4ad72de@notification=<campaign_id>` | `get_campaign` |
| `reminder` | PingLane 日历提醒，可读取一次或重复发送的日程、状态、消息和累计效果 | `pinglane-b4ad72de@reminder=<reminder_id>` | `get_reminder` |
| `store` | 当前授权连接的店铺基础信息 | `pinglane-b4ad72de@store=current` | `get_store` |

未提供搜索能力。现有材料只说明了 `list_campaigns`、`list_reminders` 等工具的存在，没有给出可查证的查询过滤参数或列表返回结构；在无法确认这些接口前，不把客户端过滤当作上游搜索，也不实现可能解析出错误引用的列表能力。

## 业务输入

- `notification=<campaign_id>`：`campaign_id` 使用上游活动 ID，仅允许字母、数字、下划线和连字符。
- `reminder=<reminder_id>`：`reminder_id` 使用上游提醒 ID，字符集同上。
- `store=current`：固定值，表示当前授权连接对应的店铺，不接受任意店铺 ID。
- 其他地址返回 `OBJECT_INVALID_REF`。

清单中的 `notification=12345` 和 `reminder=67890` 只演示地址格式。它们不是伪造的上游业务数据，也不保证在任何真实店铺中存在；实际使用时必须换成授权店铺中的真实活动 ID 或提醒 ID。`store=current` 则不需要额外 ID，在凭据有效时可直接读取。

## 业务输出

`resolve` 成功时返回：

- `type`：`notification`、`reminder` 或 `store`。
- `data`：上游 `get_campaign`、`get_reminder` 或 `get_store` 返回的原始 JSON 对象，不做字段裁剪、重命名或跨对象拼接。

没有生成顶层 `links`。现有证据没有给出这些对象之间可稳定解析的关联地址，因此不提供可能失效的引用，也不预取关联对象。

失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：地址格式不合法。
- `OBJECT_AUTH_REQUIRED`：上游提示未登录、无权限、令牌无效或 OAuth 授权不可用。
- `OBJECT_NOT_FOUND`：上游提示活动、提醒或店铺不存在。
- `OBJECT_BAD_RESPONSE`：上游成功响应中没有可解析的 JSON 对象。
- `OBJECT_UPSTREAM_ERROR`：其他上游工具错误或调用异常。

## 上游工具与中间转换

| 上游工具 | 传入参数 | 用途 |
| --- | --- | --- |
| `get_campaign` | `{ campaign_id: "<从地址解析出的 ID>" }` | 读取指定活动通知 |
| `get_reminder` | `{ reminder_id: "<从地址解析出的 ID>" }` | 读取指定提醒 |
| `get_store` | `{}` | 读取当前授权店铺 |

`index.mjs` 只完成以下必要转换：

1. 校验并拆分对象地址，拒绝不属于该适配器的格式。
2. 把地址中的业务 ID 原样放入对应上游读取参数，调用者不需要先获取内部 ID。
3. 调用 `ctx.mcp.call` 只读访问上游。
4. 优先读取 `structuredContent`；若不存在，则解析第一个文本内容块中的 JSON。
5. 把上游 `isError`、异常文本和空响应转换为上述错误码，不把错误包装成对象数据。

上游工具参数名依据材料中可见的 `automation_id`、`message_id`、`segment_id` 等命名约定采用 `campaign_id` 和 `reminder_id`。材料没有提供完整的上游工具 Schema，因此这两个参数名仍需在真实网关上验证。

## 部署

将四个文件按 ASG V1 扩展包结构部署。`gateway.yaml` 为每个原生读取工具建立独立的私有 MCP 绑定，全部标记为 `adapter_only`，并只在 `extensions.pinglane-b4ad72de.mcp_sources` 中暴露给本适配器。上游传输为 Streamable HTTP，地址为 `https://mcp.pinglane.com/mcp`，单次调用超时为 30 秒。

部署前需要提供环境变量：

- `PINGLANE_ACCESS_TOKEN`：PingLane MCP 的有效访问令牌，由网关以 `Authorization: Bearer <token>` 形式发送。文件中只写 `env:PINGLANE_ACCESS_TOKEN` 占位符，不包含任何真实凭据。

## 凭据与权限要求

- 需要先在 Shopify 安装 PingLane，并在 PingLane 中完成 MCP 的 OAuth 登录和连接授权。
- 建议仅授予只读权限；本适配器只调用读取工具，不调用发送、修改或删除工具。
- 上游说明 MCP 通过浏览器 OAuth 授权。网关是否能直接使用从 OAuth 流程取得的访问令牌作为静态 Bearer 头，取决于部署时使用的网关版本和 PingLane 对令牌方式的支持；若网关不能复用该令牌，需要在网关侧完成 OAuth 并注入有效的 `PINGLANE_ACCESS_TOKEN`。
- 上游工具不会返回购物者个人资料，报表为计数数据；但活动内容和店铺信息仍属于店铺私有数据，应按内部数据管理。

## 未实测情况

- 未在真实 PingLane 账户上执行任何读取调用，以上实现依据提供的插件说明和工具名称完成。
- 未获得 `get_campaign`、`get_reminder`、`get_store` 的完整输入、输出 Schema；`campaign_id`、`reminder_id` 参数名和响应是否带外层包装字段尚未实测。
- 清单中的活动和提醒示例 ID 仅表示格式，实际部署后需要用真实 ID 验证。
- 未验证网关静态 Bearer 头与 PingLane OAuth 访问令牌的兼容性，也未验证令牌过期后的刷新方式。
- 未实现搜索、列表分页、活动与提醒之间的关联链接、分段、自动化或报表对象；这些能力在现有材料中缺少足够的参数和返回结构证据。
