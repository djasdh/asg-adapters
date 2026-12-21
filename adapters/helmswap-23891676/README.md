# HelmSwap 适配器（helmswap-23891676）

## 上游与地址

- 上游服务：HelmSwap，仓库 `gambrelcolby63/helmswap-sdk`，登记版本 `0.2.5`。
- 远端 MCP：`https://helmswap.com/mcp`，流式 HTTP。
- 备选启动方式：`npx -y helmswap-mcp@0.2.0`，stdio。`gateway.yaml` 当前统一使用远端 HTTP。

## 对象

- `helmswap-23891676@price=<chain>:<token>`：按链和代币地址读取价格或行情，例如 `helmswap-23891676@price=ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`。
- `helmswap-23891676@trend=<chain>`：读取指定链的热门代币趋势列表，例如 `helmswap-23891676@trend=ethereum`、`helmswap-23891676@trend=solana`。

链名按上游可接受的标识传入，代码仅转为小写；代币参数保留原始大小写。适配器不把上游返回的行情或趋势重新拼造成新对象，返回值原样放在 `data` 中；趋势接口若直接返回数组，则包装为 `{ chain, items }`。

## 部署

将 `gateway.yaml` 合入网关配置。两个上游工具分别绑定独立源实例，扩展 `helmswap-23891676` 只引用这两个源；`adapter_only: true` 避免原生工具直接暴露。适配器入口为 `index.mjs`。

## 凭据要求

读取价格和趋势理论上不需要钱包私钥或 API 密钥。登记信息中的 `X-Helm-Key` 是可选的开发者密钥，仅用于降低机器人或 API 费率档位，不是钱包密钥；本适配器未配置该请求头，也未使用任何环境变量凭据。若实测发现匿名读取受限，可再增加 `headers: { X-Helm-Key: "env:HELM_API_KEY" }`，密钥只能由部署环境注入。

## 未实测情况

- 未对实时上游发起调用，以上对象和错误映射仅完成静态实现。
- 任务节选只包含登记元数据、产品描述和对象名，没有包含 `tools/list` 结果及输入 Schema。当前按 `get_token_price`（参数 `chain`、`token`）和 `get_trending_tokens`（参数 `chain`）绑定；部署前应通过上游工具列表核对实际工具名、参数名、支持的链标识和返回结构，必要时同步调整 `gateway.yaml` 与 `index.mjs` 中的源常量或参数。
- 节选未提供可确认的搜索工具或搜索参数，因此未声明 `search` 能力。
- 工具错误若包含未找到语义会映射为 `OBJECT_NOT_FOUND`，其他工具错误为 `UPSTREAM_ERROR`，调用异常为 `UPSTREAM_UNAVAILABLE`，响应无法解析为 `UPSTREAM_INVALID_RESPONSE`。
