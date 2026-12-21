# chatfairy-270cfb29

## 定位

- 适配器身份：`chatfairy-270cfb29`，按任务给定的 `adapterId` 原样使用。
- 上游平台身份：ChatFairy，仓库 `Kelin-Studio/chatfairy-mcp`，公开 MCP 地址 `https://chatfairy.chat/api/mcp/public`。
- 平台能力与适配器身份分开：`chatfairy-270cfb29` 只决定本扩展包的 ref 前缀和网关扩展键，不代表上游平台名称。

## 实现范围

本版本只提供一个可查证的只读业务对象 `whatsapp-market`，使用上游公开 npm 包中的免费、无账号、无网络计算工具 `estimate_whatsapp_cost`。

未实现 `email`、`user`、`chat` 对象，也未实现搜索能力，原因如下：

- 公开服务器只公开说明 `explain_chatfairy`、`get_pricing`、`estimate_whatsapp_cost` 三个工具，未提供可据此编写的完整输入 Schema。
- 账号服务器的会话、知识、预约、用量等工具需要 OAuth 2.1 或组织 API Key，且节选中只有工具名称和摘要，没有输入输出 Schema。按“只实现能查证的能力、不猜测上游接口”的要求，不将其写入本包。
- 可用工具中没有返回候选列表的搜索工具，因此不声明 `provides: ["search"]`，也不导出 `engine`。

## 业务输入

- 对象类型：`whatsapp-market`
- 地址格式：`chatfairy-270cfb29@whatsapp-market=<country_code>`
- 支持的 `country_code`：`SG`、`MY`、`HK`、`ID`、`IN`、`GB`、`US`、`CA`。这些代码与上游 `estimate_whatsapp_cost` 的 `country` 别名表和费率读取函数的支持范围一致。
- 有效示例：
  - `chatfairy-270cfb29@whatsapp-market=SG`
  - `chatfairy-270cfb29@whatsapp-market=MY`
- 不区分布局中“美国/加拿大”两个代码：上游把 `US` 和 `CA` 都映射到 `North America`，但调用后返回的 `market` 为 `North America`。
- 不支持市场代码或格式错误时返回 `OBJECT_INVALID_REF`。

## 上游工具与中间转换

- 上游工具：`estimate_whatsapp_cost`
- 网关实例：`chatfairy_270cfb29_estimate_whatsapp_cost`，`adapter_only: true`，只绑定上述一个工具。
- 转换步骤：
  1. `index.mjs` 解析 `whatsapp-market=<country_code>`。
  2. 校验代码属于支持集合，避免把上游工具错误当作对象。
  3. 调用 `ctx.mcp.call('estimate_whatsapp_cost', { country: <country_code> })`。上传入的 `country` 就是地址中的两位代码本身，不需要调用者再获取内部 ID，也没有额外参数拼接。
  4. 上游返回 `structuredContent`，或从 `content[0].text` 解析 JSON。
  5. 校验 `market`、`currency`、`rates_effective`、`rates_read_on`、`source` 均为字符串后，作为 `whatsapp-market` 的 `data` 返回。
- 本对象故意不传任何消息量。上游的 `service_messages`、`utility_messages`、`marketing_messages`、`authentication_messages` 默认均为 0，`business_numbers` 默认 1。因此返回的是该市场的费率元数据，`total_per_month` 为 0，`lines` 中各费用行也为 0；它不是任何实际费用报价。

## 业务输出

`resolve` 返回：

```json
{
  "type": "whatsapp-market",
  "data": {
    "market": "Singapore",
    "currency": "SGD",
    "total_per_month": 0,
    "free_service_messages_applied": 0,
    "lines": [],
    "rates_effective": "1 October 2026",
    "rates_read_on": "18 October 2026",
    "assumptions": [],
    "source": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing#rate-cards-and-volume-tiers"
  }
}
```

实际字段值以上游当时返回为准。本对象不提供 `links`，不预取其他对象，也不在适配器中做跨市场组合、筛选、费用计算或导出。

## 部署

`gateway.yaml` 使用 stdio 启动方式：

```yaml
transport:
  type: stdio
  command: npx
  args: ['-y', 'chatfairy-mcp@1.2.0']
```

- 运行环境需要 Node.js 22.6 或更高版本，以及能够执行 `npx` 的 npm 环境。
- 首次或缓存缺失时需要访问 npm 仓库下载 `chatfairy-mcp@1.2.0`。
- 上游该工具是本地纯计算工具，不发起向其服务器的业务请求，也不需要把任何 ChatFairy 密钥传给工具。
- `extensions.chatfairy-270cfb29.mcp_sources` 只包含已绑定的实例，且实例属于 `search.sources`。

## 凭据要求

- 本版本无凭据要求，不需要 `Authorization`、`API Key`、OAuth 或环境变量。
- 如需使用 ChatFairy 账号侧的会话、用户、知识或预约数据，应另行基于经过确认的账号工具 Schema 和 OAuth/组织 API Key 方案扩展；本包不包含实际凭据，也不尝试绕过认证。

## 未实测说明

- 本包依据提供的仓库节选、工具源码和 README 编写，未在真实网关中启动验证，也未实际执行 `npx -y chatfairy-mcp@1.2.0`。
- `estimate_whatsapp_cost` 的参数、默认值和返回字段来自节选中的 `src/tools/estimate-whatsapp-cost.ts` 与 `src/data/whatsapp-rates.ts`；部署后仍应以实际返回校验对象字段。
- 费率会按季度变化，对象中的 `rates_effective`、`rates_read_on` 和 `source` 是判断数据时效性的依据。
