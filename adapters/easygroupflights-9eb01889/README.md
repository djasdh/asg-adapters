# easygroupflights 单源适配器

适配器 ID：`easygroupflights-9eb01889`

## 上游

- 服务：easygroupflights（`com.easygroupflights/easygroupflights`），版本 2.2.0。
- 仓库：<https://github.com/codeblockssk/easygroupflights-mcp>
- MCP 地址：<https://mcp.easygroupflights.com/mcp>，使用 Streamable HTTP。
- 证据修订：`52e2ee9a55f12e835f7f4ebc1c4c0fd0582925b1`。

## 提供的对象

仅提供 `flight`，表示 `egf_get_offer` 读取到的单个机票报价：

- 地址格式：`easygroupflights-9eb01889@flight=<offer_id>`
- `offer_id` 是由上游 `egf_search_flights` 返回的不透明报价标识。
- 适配器调用 `egf_get_offer` 时只传 `offer_id`，返回上游的 `structuredContent`；若上游只返回文本，则尝试解析其中的 JSON。
- 报价通常约 30 分钟内有效；过期后应重新获取新的 `offer_id`。

不提供 `group` 和 `price` 对象：

- `group`：上游的团体报价流程是 `egf_prepare_group_quote` 与写操作 `egf_request_group_quote` 的两步流程，没有可由 ID 独立读取的团体业务对象；适配器不调用写操作。
- `price`：价格是报价 `flight` 的内部字段，材料中没有独立的报价价格 ID，也没有可按 ID 单独读取的价格接口。
- 不提供搜索：节选未给出 `egf_search_flights` 的完整入参 Schema，无法可靠构造查询；`egf_search_guides` 返回的是指南和文章，不是本适配器声明的业务对象，也没有可按地址冷启动读取的对应工具。

## 部署

`gateway.yaml` 直接绑定远端 Streamable HTTP 服务：

- 原生工具：`egf_get_offer`
- 传输：HTTP，无本地 npm 进程
- 超时：30000 毫秒
- 网关运行环境需要能够访问 `https://mcp.easygroupflights.com/mcp`

## 凭据要求

适配器不需要任何凭据，也不发送 `Authorization` 头。上游服务公开可调用；`GATEWAY_TOKEN` 在上游只用于区分网关调用和普通直连调用、提高限流额度，并不是访问门槛。本配置未使用该可选令牌。

需要注意：上游的票价工具（`egf_search_flights`、`egf_get_offer`）只有在服务端配置了 `PELIKAN_MCP_URL` 时才会出现在 `tools/list` 中。若当前部署未启用票价后端，本适配器无法读取报价。

## 未实测与限制

- 本次交付未调用上游，未验证 `egf_get_offer` 当前是否在远端公开、响应字段、错误文本和限流行为。
- 节选未包含 `egf_get_offer` 的完整输入/输出 Schema；实现依据 README 中“按 `offer_id` 获取单个报价”的说明，输出 Schema 仅声明为对象。
- 没有可用的真实 `offer_id`，因此 manifest 的示例 `flight=<offer_id>` 是地址格式占位符，不是可直接解析成功的真实报价。实际使用时必须先通过上游 `egf_search_flights` 获得报价 ID。
- 错误码仅按上游错误文本做保守归类：不存在、失效或过期归为 `OBJECT_NOT_FOUND`；授权类信息归为 `OBJECT_AUTH_REQUIRED`；其余错误原样概括返回。
