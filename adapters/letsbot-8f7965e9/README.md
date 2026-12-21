# letsbot-8f7965e9

LetsBot WhatsApp Business MCP 的只读适配器。当前只暴露一个可查证的业务对象：`store`，用于读取 LetsBot 工作区（店铺）的账户概况，包括套餐与已连接渠道。

## 业务输入

调用者使用对象地址：

`letsbot-8f7965e9@store=account`

这是 `store` 类型唯一支持的地址。网关把 `store=account` 交给适配器解析；无需调用者提供内部 ID、会话、语言或先执行搜索。

地址不匹配时抛出 `OBJECT_INVALID_REF`。

## 业务输出

成功时返回：

```js
{
  type: 'store',
  data: { /* 上游 get_account_overview 返回的工作区概况对象 */ }
}
```

`data` 原样保留上游返回的账户概况，不虚构套餐、渠道或计数字段。若上游返回错误，则抛出带 `code` 的错误：

- `OBJECT_AUTH_REQUIRED`：上游提示未授权、认证失败或令牌问题。
- `OBJECT_UPSTREAM_ERROR`：上游工具错误或其他调用失败。
- `OBJECT_INVALID_RESPONSE`：上游成功返回但内容为空、不是 JSON 或不是对象。

## 上游工具与中间转换

- 上游：`LetsBot`，远程 Streamable HTTP MCP，地址 `https://letsbot.net/mcp`。
- 使用工具：仅 `get_account_overview`。
- 适配器先精确校验地址为 `store=account`，再调用 `ctx.mcp.call('get_account_overview', {})`。
- 结果优先读取 `structuredContent`；若不存在，则取 `content` 中的文本并解析为 JSON。
- 校验结果必须是非数组对象，然后包装为 `store` 对象返回。
- 不把上游的多个工具逐一映射；没有证据的工具、分页、搜索和关联对象均不实现，也不生成不可解析的引用。

## 部署

1. 将本目录作为扩展 `letsbot-8f7965e9` 部署，并加载 `gateway.yaml` 中的 `letsbot_8f7965e9_account_overview` 来源。
2. 设置环境变量 `LETSBOT_AUTHORIZATION`，其值为完整的 HTTP 头内容，例如包含 `Bearer ` 前缀和 LetsBot API Key。仓库和配置中不包含实际密钥。
3. 确认网关能访问 `https://letsbot.net/mcp`。
4. 调用者直接使用 `letsbot-8f7965e9@store=account` 读取对象，不需要先搜索或获取内部 ID。

## 凭据与账号条件

- 所有 `tools/call` 都需要 LetsBot OAuth 登录或 API Key；本适配器的网关配置采用 API Key Bearer 头。
- LetsBot 账号需具备 **API + MCP** 附加功能，或处于有效的 14 天试用期。
- 需要已连接 WhatsApp 号码，并在 LetsBot 面板的 Developers → Authentication Data 获取 API Key。
- 若采用 OAuth 2.1 + PKCE，需要由支持该流程的 MCP 客户端或网关完成登录；本适配器不实现 OAuth 登录流程。
- 本文不包含任何实际凭据。

## 未实测与证据边界

- 编写时没有可用 LetsBot 凭据，因此未实际调用 `get_account_overview`，示例地址未做在线读取验证。
- 现有材料只能确认 `get_account_overview` 存在、只读、需要认证，并返回工作区套餐与已连接渠道；未给出其完整输入 Schema、响应字段名和错误响应的精确结构。
- 因此实现不对账户概况做字段级假设，只做对象级校验并原样返回。
- 上游文档列出消息、模板、收件箱、联系人、活动、商店订单等大量能力，但节选没有提供相应工具名、参数或返回 Schema；为避免猜测接口，本适配器未实现 `message`、`order`、`email`、`api` 等其他对象，也未声明搜索能力。
- `store` 类型在此表示 LetsBot 工作区/店铺的账户级概况，不表示单个商店订单；未提供可解析的渠道或订单引用，因此不生成 `links`。
