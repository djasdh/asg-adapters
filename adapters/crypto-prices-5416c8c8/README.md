# crypto-prices-5416c8c8

## 适配器定位

本扩展包把 Crypto Prices Mcp 暴露的业务能力限定为两个只读业务对象：

- `crypto`：按币种符号和计价货币读取单个实时价格报价。
- `trending`：读取当前热门币种列表快照，属于公开动态数据，可免费读取。

不提供关键词搜索能力：上游节选只给出了 `get_price` 与 `list_trending`，没有可用的关键词或多条件搜索工具，因此 manifest 未声明 `provides: ["search"]`，也未伪造搜索入口。

## 业务地址与输入

### crypto

地址格式：

`crypto-prices-5416c8c8@crypto=<symbol>/<currency>`

业务输入：

- `symbol`：币种符号，例如 `btc`、`eth`、`sol`。适配器会转为小写。
- `currency`：三位字母计价货币代码，例如 `usd`、`eur`、`uah`。适配器会转为小写。

示例：

- `crypto-prices-5416c8c8@crypto=btc/usd`
- `crypto-prices-5416c8c8@crypto=eth/uah`

实际上游调用：

- 工具：`get_price`
- 参数：`{ "symbol": "<小写符号>", "currency": "<小写货币>" }`
- 允许地址直接冷启动，不依赖先前搜索、会话或工具列表。
- 该工具在上游定价中为付费工具，需要调用方或 MCPize 链路具备 x402 支付能力。

输出：

- 返回类型为 `crypto`，`data` 为上游价格对象。
- 适配器校验响应必须是非空对象，并至少包含价格类字段（字段名匹配 `price`、`rate` 或 `value`）。
- 若上游以工具错误返回 402、payment、x402 或 USDC 相关信息，适配器抛出带 `OBJECT_AUTH_REQUIRED` 的错误；其他工具错误映射为 `UPSTREAM_TOOL_ERROR`。

### trending

地址格式：

`crypto-prices-5416c8c8@trending=now`

业务输入：

- 无业务参数，只用固定地址 `trending=now` 表示读取当前热门币种快照。

实际上游调用：

- 工具：`list_trending`
- 参数：`{}`
- 该工具在上游定价中为免费工具，无调用者侧密钥要求。

输出：

- 返回类型为 `trending`，`data` 为上游热门币种对象。
- 如果上游返回顶层数组，适配器将其包装为 `{ "items": [...] }`，保证对象 `data` 为对象结构。
- 如果上游返回空对象或带 `error` 字段，适配器抛出 `OBJECT_NOT_FOUND`。

## 上游工具及中间转换

| 上游工具 | 用途 | 适配器转换 |
| --- | --- | --- |
| `get_price` | 读取指定币种在指定计价货币下的价格 | 解析 `crypto=<symbol>/<currency>`，统一转为小写后传给上游；校验响应为对象且含价格字段 |
| `list_trending` | 读取当前热门币种列表 | 无参数调用；对象原样返回，顶层数组包装为 `items` 字段 |

统一响应解析规则：

- 优先读取 MCP 响应中的 `structuredContent`。
- 没有 `structuredContent` 时解析首个文本内容为 JSON。
- `isError` 不被当作业务对象，而是转换为适配器错误。
- 非 JSON、空响应、缺少价格字段等异常均显式报错。

## 部署

- 将本目录四个文件作为 V1 扩展包交给 ASG 网关加载。
- `asg-extension.json` 的 `id` 为 `crypto-prices-5416c8c8`，`entry` 为 `index.mjs`。
- `gateway.yaml` 在 `extensions.crypto-prices-5416c8c8.mcp_sources` 中绑定两个私有 MCP 实例：
  - `crypto_prices_get_price` 对应上游工具 `get_price`
  - `crypto_prices_list_trending` 对应上游工具 `list_trending`
- 上游为远端 Streamable HTTP MCP，地址固定为 `https://crypto-prices-mcp.mcpize.run/mcp`。
- 两个实例均为 `adapter_only: true`，不直接暴露给最终业务调用者。

## 凭据与支付要求

- 上游公开地址未声明需要 API Key 或静态 Bearer Token，因此 `gateway.yaml` 未放置凭据头，也不包含任何实际凭据。
- `list_trending` 为免费工具，可用于无凭据验证适配器和上游连通性。
- `get_price` 为付费工具，按上游清单需要 x402 支付能力（USDC on Base，由 MCPize 网关结算模式承载）。调用者若未提供支付能力，读取 `crypto` 会失败；适配器会将相关工具错误标记为需要支付授权。
- 如后续部署环境需要在网关层附加认证头，只能使用 `env:NAME` 形式注入，不得在仓库写入密钥值。

## 未实测情况与接口边界

- 本适配器未在真实网络环境中调用上游，也未验证真实 x402 支付流程。
- 任务节选包含了工具名称、价格和功能描述，但没有给出 `get_price` 与 `list_trending` 的完整输入 Schema。因此本实现按描述使用 `get_price(symbol, currency)` 与 `list_trending()`；首次部署后应通过实际 MCP `tools/list` 或一次真实调用校验参数名、参数大小写以及上游返回字段。
- 价格对象的具体字段以 CoinGecko 包装层实际返回为准；适配器仅强制要求是非空对象且存在价格类字段，没有伪造缺失字段。
- 热门币种响应不拆分为逐币种引用，避免在未确认字段结构时生成不可解析地址；该快照作为独立 `trending` 对象返回。
- 因上游未提供查询型搜索工具，本包没有声明搜索运行时；后续若上游新增搜索工具，应另加 `search_engines` 与对应 `engine` 导出，并保持 `engine.id` 为 `gateway.search:<engine.name>`。
