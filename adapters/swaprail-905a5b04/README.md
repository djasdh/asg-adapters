# swaprail-905a5b04

SwapRail 代币兑换报价适配器，仅暴露只读的 `quote` 对象。

## 上游信息

- 上游服务：SwapRail（MCP 注册名 `dev.workers.aiutino-sfida.swaprail/swaprail`）
- 仓库：`idioma/swaprail`
- 固定修订：`48f6b73c38dbcbc96a0508bb2d6d72a4f6f52cc5`
- MCP 地址：`https://swaprail.aiutino-sfida.workers.dev/mcp`
- 传输方式：Streamable HTTP
- 上游工具：`swap_quote`（只读报价）、`swap_build`（构建未签名交易）
- 上游说明：基于 KyberSwap 聚合器，覆盖 base、arbitrum、ethereum、optimism、polygon、bsc、avalanche、linea、scroll、zksync；报价已扣除 0.15% 服务费。

本适配器只调用 `swap_quote`。`swap_build` 会生成待签名交易，不属于本适配器的只读报价范围，因此未绑定。

## 对象与地址

对象类型：`quote`

引用格式：

```text
swaprail-905a5b04@quote=<chain>:<tokenIn>:<tokenOut>:<amountIn>
```

示例（Base 链，0.001 ETH 兑换 USDC，来自上游 README 的示例参数）：

```text
swaprail-905a5b04@quote=base:native:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913:1000000000000000
```

参数说明：

- `chain`：链名，不区分大小写。
- `tokenIn` / `tokenOut`：`0x` 开头的 40 位十六进制代币地址，或 `native` / `ETH`。`native` 和 `ETH` 会在实现内转换为上游要求的原生币占位地址。
- `amountIn`：输入数量，必须是正整数字符串，单位为代币最小单位（如 wei）。
- 上游返回的原生币地址会以 `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` 呈现。

`quote` 数据的核心字段包括 `chain`、`chainId`、`tokenIn`、`tokenOut`、`amountIn`、`amountOut`、`amountInUsd`、`amountOutUsd`、`gasUsd`、`feeBps`、`feeNote`、`router`。美元估值字段可能是字符串、数字或空值，适配器不会改写上游数值。

## 调用链与冷启动

1. 直接解析完整引用中的 `<chain>:<tokenIn>:<tokenOut>:<amountIn>`。
2. 通过 `ctx.mcp.call('swaprail_swap_quote', { chain, tokenIn, tokenOut, amountIn })` 调用上游 `swap_quote`。
3. 解析 `structuredContent` 或文本内容中的 JSON，校验链、代币地址、输入数量和输出数量。
4. 返回 `{ type: "quote", data }`。

引用本身携带全部查询参数，可直接 `fetch`，不依赖之前的搜索、工具列表、会话或对话。适配器不提供搜索能力，因为上游没有用于枚举报价或代币的搜索工具，已查证的能力只有按参数查询报价。

## 凭据要求

上游公开端点无需账号、API 密钥或请求头凭据。网关配置中没有任何密钥占位符，也不需要设置环境变量。

## 部署

1. 将 `asg-extension.json` 和 `index.mjs` 放入扩展目录，目录或注册项 ID 使用 `swaprail-905a5b04`。
2. 将 `gateway.yaml` 片段合并进网关配置，保持 `search.sources.swaprail_swap_quote` 与 `extensions.swaprail-905a5b04.mcp_sources` 的对应关系。
3. 上游是托管远端 MCP，网关通过 HTTP 直接连接，无需安装 npm 包、启动本地进程或额外依赖。
4. 单文件 ESM，无第三方依赖。

## 未实测与注意事项

- 本次交付未对托管端点进行联网实测；示例参数取自上游 README，实际可用性取决于上游服务、KyberSwap 聚合路由和链上流动性。
- 报价是动态数据，同一引用在不同时间可能返回不同 `amountOut`、美元估值、gas 估值或路由；无可用路由时上游会报错，适配器返回 `OBJECT_NOT_FOUND`。
- 地址格式错误、未知链、非法代币或非正数 `amountIn` 返回 `OBJECT_INVALID_REF`。
- 网关调用超时设置为 30 秒；上游或聚合器故障、网络错误会以调用错误向上传递，不会伪造报价。
- 报价仅供参考，不构成交易建议；本适配器不构建、不签名、不发送任何交易。
