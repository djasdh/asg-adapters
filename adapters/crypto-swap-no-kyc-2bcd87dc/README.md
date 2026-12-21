# Crypto Swap No KYC 单源适配器

## 上游与地址

- 上游服务：Zcash Swap（Crypto Swap No KYC）
- MCP 远端地址：`https://zcashswap.app/mcp`，使用 Streamable HTTP
- 上游仓库：`https://github.com/zcashswap/crypto-swap-no-kyc-mcp`
- 适配器 ID：`crypto-swap-no-kyc-2bcd87dc`

## 提供的能力

- 搜索：`gateway.search:crypto-swap-no-kyc-2bcd87dc`
  - 通过上游只读工具 `find_coins` 按名称、符号或网络查找币种。
  - 返回结果引用格式为 `crypto-swap-no-kyc-2bcd87dc@crypto=<code>`。
- 对象 `crypto`：按币种代码读取币种记录，例如 `crypto-swap-no-kyc-2bcd87dc@crypto=BTC`。
  - 解析时调用 `find_coins`，并只接受返回记录中完全匹配的 `code`。
- 对象 `price`：读取指定数量的兑换报价，例如 `crypto-swap-no-kyc-2bcd87dc@price=BTC->ETH?amount=1`。
  - 解析时调用只读工具 `get_quote`，需要币种代码、目标币种代码和正数金额。

`music-track` 没有可查证的上游能力，因此未暴露。`create_swap` 会创建兑换，属于写操作，未绑定；`get_limits`、`check_address`、`get_swap_status` 也没有可独立寻址的业务对象需求，未暴露。

## 部署

`gateway.yaml` 直接将 `find_coins` 和 `get_quote` 绑定为远端 MCP 源，不需要在本地安装 npm 包或启动桥接进程。`index.mjs` 仅通过 `ctx.mcp.call` 调用这两个源，并在内部完成地址解析、工具参数组装、结果校验和引用生成。

## 凭据要求

上游文档说明该 MCP 服务不要求 API Key 或登录。适配器不包含任何凭据；如果上游以后返回鉴权错误，读取对象会抛出 `OBJECT_AUTH_REQUIRED`，搜索会返回失败结果。

## 未实测与兼容性说明

- 尚未对上游进行实际联网调用，示例地址和返回结构依据上游 README 编写。
- 币种列表从上游 JSON 响应中的币种数组提取，并只根据实际返回的 `code` 生成引用，不伪造币种或 ID。
- `get_quote` 的参数据文档语义使用 `from`、`to`、`amount`；如上游实际参数名或响应包装不同，需要联网验证后调整。
- 所有能力均为只读；未绑定、未调用任何创建兑换或资金操作。
