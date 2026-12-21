# ophis-39091ce2

Ophis MCP（上游标识 `fi.ophis/mcp`，Streamable HTTP 地址 `https://mcp.ophis.fi/mcp`）的业务适配器。平台侧适配器身份为 `ophis-39091ce2`，与上游服务身份分开；网关扩展键与 manifest 的 `adapterId` 均为 `ophis-39091ce2`。

本适配器只读访问上游，提供三个业务对象：`price`、`order`、`portfolio`。不提供搜索能力，`provides` 为空数组；原因是上游没有直接返回可寻址候选集的搜索工具，`resolve_token` 只作为符号解析的内部步骤，不把其歧义或近似匹配包装成对外搜索候选。

## price

业务含义：读取 Ophis 订单簿对一段指定 swap 的报价。

业务输入：

- `chain`：EVM 链 ID，正整数。
- `sell`、`buy`：卖出/买入代币，可以是 `0x` 开头的 40 位 EVM 地址，也可以是可信代币符号（如 `WETH`、`COW`）。
- `kind`：`sell` 或 `buy`。
- `amount`：原子单位（uint256 十进制字符串）。`kind=sell` 时表示卖出量；`kind=buy` 时表示期望买入量。
- `from`：交易账户地址，报价为账户感知。
- 可选 `validForSeconds`：正整数报价有效期。
- 可选 `isStablePair`：`true`/`false`，传给上游做稳定币对断言；省略时由上游自动分类。

中间转换与上游工具：

1. 若 `sell`/`buy` 是符号，则调用上游 `resolve_token` 解析为规范地址；`found=false`、`ambiguous=true`、缺少规范地址或返回地址非法时直接失败，不取首个匹配。
2. 调用上游 `get_quote` 获取报价，原样保留上游返回结构，不重写金额。

输出：`type` 为 `price`，`data` 为上游 `get_quote` 原始响应；`links.order` 给出相同交易参数的 `order` 引用（默认 100 bps 滑点），不预取订单。

示例：

`ophis-39091ce2@price=chain=1&sell=WETH&buy=COW&kind=sell&amount=10000000000000000&from=0x000000000000000000000000000000000000dEaD`

## order

业务含义：针对指定账户和交易参数，生成一份有界的、待签名的订单。适配器不签名、不提交；`submit_order` 不在绑定范围内。

业务输入：

- `chain`：EVM 链 ID。
- `owner`：订单所有者与签名账户地址；上游会把 receiver 固定为 owner。
- `sell`、`buy`：卖出/买入代币，可以是地址或可信符号。
- `kind`：`sell` 或 `buy`。
- `amount`：原子单位。`kind=sell` 为精确卖出量；`kind=buy` 为精确买入量。
- 可选 `slippageBps`：0 到 5000，默认 100。
- 可选 `validForSeconds`：订单有效期，至少 60 秒。
- 可选 `isStablePair`：稳定币对断言。
- 可选 `partiallyFillable`：是否允许部分成交。
- 可选 `referrerCode`：传给上游的推荐码；空字符串表示显式退出默认推荐码。

中间转换与上游工具：

1. 按 `price` 相同规则解析代币符号，歧义或缺失即失败。
2. 先调用 `get_quote` 获取实时报价。读取报价核心时优先取 `quote` 字段，否则取顶层字段；要求 `sellAmount`、`buyAmount` 为正整数原子单位字符串。
3. 按 `kind` 和 `slippageBps` 计算订单限价，全部使用 BigInt 做整数运算：
   - `kind=sell`：`sellAmount = amount`，`buyAmount = floor(quote.buyAmount × (10000 - slippageBps) / 10000)`。
   - `kind=buy`：`buyAmount = amount`，`sellAmount = ceil(quote.sellAmount × (10000 + slippageBps) / 10000)`。
4. 调用上游 `build_order`，传入 `owner`、代币地址、计算出的 `sellAmount`/`buyAmount`、`kind`、`slippageBips` 及用户提供的可选参数。不传 `feeAmount`，不提供自定义 receiver。
5. 原样返回 `build_order` 结果，并附带 `links.price` 指向同参数报价引用。

输出：`type` 为 `order`，`data` 包含 `order`、`signing`、`fullAppData`、`appDataHash`、`partnerFee`、`next` 等上游字段。

示例：

`ophis-39091ce2@order=chain=1&owner=0x000000000000000000000000000000000000dEaD&sell=WETH&buy=COW&kind=sell&amount=10000000000000000&slippageBps=100`

## portfolio

业务含义：读取一个地址跨链的原生与 ERC-20 余额快照。

业务输入：

- `owner`：要读取余额的钱包地址。
- 可选 `chains`：逗号分隔的链 ID 列表；不传时由上游按其支持的公开 RPC 链扫描。
- 可选 `tokens`：可重复出现，格式为 `<chainId>:<address>[,<address>...]`，表示指定链上要额外读取的 ERC-20 地址。每条链最多 50 个代币；若同时给出 `chains`，`tokens` 中的链必须在 `chains` 内。

中间转换与上游工具：

- 解析并校验 `chains`、`tokens`，转换为上游 `get_portfolio` 需要的 `chainIds` 和字符串键的 `tokensByChain`，然后调用 `get_portfolio`。
- 原生余额始终由上游返回；单链 RPC 失败由上游在响应中内联，不把错误当余额对象。

输出：`type` 为 `portfolio`，`data` 为上游 `get_portfolio` 原始响应。该对象没有分页链接。

示例：

`ophis-39091ce2@portfolio=owner=0x000000000000000000000000000000000000dEaD&chains=1`

## 错误与边界

- 地址格式错误、缺少必需参数、参数越界：抛出 `OBJECT_INVALID_REF`。
- 代币符号无法唯一解析，或上游报价明确表示无有效报价/无流动性：抛出 `OBJECT_NOT_FOUND`。
- 上游返回 `isError` 或其他上游失败：抛出 `UPSTREAM_ERROR`；无法调用上游：抛出 `UPSTREAM_UNAVAILABLE`。
- 所有上游调用通过 `ctx.mcp.call` 完成，不直接访问网络，不添加 npm 依赖。
- 适配器不持有私钥、不签名、不提交订单，也不缓存会话或报价。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. 网关按 `ophis-39091ce2` 加载 manifest；`entry` 为 `index.mjs`。
3. `gateway.yaml` 中四个私有 MCP 源均设置 `adapter_only: true`，并归属到 `extensions.ophis-39091ce2.mcp_sources`。这些源不对业务层直接暴露，只供 `index.mjs` 使用。
4. 上游为公开无凭据的 Streamable HTTP MCP，不需要在网关配置 Authorization 或其他环境变量。运行环境需允许访问 `https://mcp.ophis.fi/mcp`。

## 凭据、限流与未实测说明

- 本适配器未配置任何实际凭据，也不需要用户登录。
- 上游是公开无认证服务；若部署环境需要代理、出口访问控制或处理上游限流，应由网关外层完成，不在适配器中嵌入密钥。
- 本次交付未在真实网关或真实 `mcp.ophis.fi` 上执行端到端实测。对象地址、参数和上游工具名均依据所提供的源码与 Schema 摘录实现；`get_quote`、`get_portfolio` 的完整返回字段以上游实际响应为准，适配器对这两类数据不做字段裁剪。
- 示例中的 `0x000000000000000000000000000000000000dEaD` 是公开占位地址。上游报价与订单构建是账户感知的；若订单簿对示例账户执行余额或授权检查并拒绝，实际调用应改用有相应资产或授权的真实交易账户。`portfolio` 示例只读链 1，不依赖账户资产。
