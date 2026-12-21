# SafeToCall 合约变更检查适配器

适配器 ID：`safetocall-contract-change-check-not-8f4138ec`

## 上游与地址

- 上游：SafeToCall MCP，`xyz.safetocall/safetocall`
- 远端地址：`https://safetocall.xyz/mcp`（Streamable HTTP）
- 仓库：`https://github.com/AvrahamAdvisory/safetocall-mcp`
- 上游工具：`check_contract_before_send(chain_id, address)`
- 支持链：Ethereum `1`、Optimism `10`、BSC `56`、Polygon `137`、Base `8453`、Arbitrum One `42161`

## 对象与调用方式

仅声明 `contract` 对象。引用格式：

```text
safetocall-contract-change-check-not-8f4138ec@contract=<chainId>:<0x地址>
```

示例：

```text
safetocall-contract-change-check-not-8f4138ec@contract=1:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
```

适配器解析链 ID 和合约地址后调用 `check_contract_before_send`，将上游返回的对象原样作为 `data` 返回。上游返回的是交易前检查结果，不是安全审计；即使结论为 `no_flags_found`，也应阅读结果中的 `not_checked` 或限制说明。

上游材料只记录了这一个工具，且该工具只接受链 ID 和合约地址，没有交易哈希或交易查询接口，因此没有声明 `transaction` 对象，避免把合约检查伪装成交易对象。

## 部署

`gateway.yaml` 使用远端 MCP 源 `safetocall_contract_check`，通过 Streamable HTTP 连接 `https://safetocall.xyz/mcp`，并将该源绑定到本扩展。适配器只通过 `ctx.mcp.call` 访问上游，只读，不调用任何写操作。

## 凭据要求

远端免费 MCP 无需账号或凭据。根据上游 README，免费额度为每 IP 每分钟 10 次、每天 30 次，全局每天 500 次。超过限额时的具体错误形式未在材料中给出，适配器会将其作为上游错误处理。

材料中提到的本地 PyPI 包、付费 HTTP API、`SAFETOCALL_PAYER_KEY_FILE` 和 x402 支付均未被本适配器使用，因此不需要配置任何密钥或付款文件。

## 未实测情况

本适配器未在真实网络环境中实际调用上游进行验证。实现依据材料中的工具名、参数和返回说明编写，响应解析兼容 MCP 的 `structuredContent` 或 `content[].text` 中的 JSON；未独立验证免费 MCP 返回对象的全部字段、错误响应格式及限流错误内容。若上游实际返回纯文本而非 JSON，或调整工具名与参数，需要按真实响应更新解析逻辑。
