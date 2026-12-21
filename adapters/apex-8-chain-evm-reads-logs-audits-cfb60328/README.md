# apex-8-chain-evm-reads-logs-audits-cfb60328

APEX 8 链 EVM 只读适配器。平台身份是上游 APEX MCP；本适配器身份是 `apex-8-chain-evm-reads-logs-audits-cfb60328`，只暴露两个业务原子能力：按链和地址读取合约审计、按链和代币地址读取代币风险门禁。不把上游工具逐个映射为业务能力，也不提供搜索。

## 业务对象与输入

两种对象都按 `链:地址` 直接寻址，地址必须是 40 位十六进制 EVM 地址，调用者不需要先查询内部 ID。

支持的链标识：`base`、`ethereum`、`arbitrum`、`optimism`、`polygon`、`bnb`、`arc`。地址会转为小写后传给上游，并用于生成规范引用。

### contract

- 引用：`apex-8-chain-evm-reads-logs-audits-cfb60328@contract=<chain>:<0x地址>`
- 业务输入：链、合约地址。
- 上游工具：`contract_audit`。
- 参数转换：`contract=<chain>:<address>` 转为 `{ "address": "<小写地址>", "chain": "<链>" }`。
- 输出：`{ "type": "contract", "data": <上游返回的对象> }`。`data` 原样保留上游业务字段，不推测或补齐未返回的审计结论。

示例：

```text
apex-8-chain-evm-reads-logs-audits-cfb60328@contract=base:0x940181a94a35a4569e4529a3cdfb74e38fd98631
```

### crypto

- 引用：`apex-8-chain-evm-reads-logs-audits-cfb60328@crypto=<chain>:<0x代币地址>`
- 业务输入：链、代币合约地址。
- 上游工具：`token_rug_gate`。
- 参数转换：`crypto=<chain>:<address>` 转为 `{ "token": "<小写地址>", "chain": "<链>" }`。
- 输出：`{ "type": "crypto", "data": <上游返回的对象>, "links": { "contract": { "ref": "...@contract=...", "text": "该代币合约的审计结果" } } }`。
- 关联对象只通过 `links.contract` 暴露，不预取；Agent 需要时再解析该引用。

示例：

```text
apex-8-chain-evm-reads-logs-audits-cfb60328@crypto=base:0x940181a94a35a4569e4529a3cdfb74e38fd98631
```

## 响应解析与错误

`ctx.mcp.call` 的结果若带 `structuredContent`，直接校验其为非数组对象；否则读取第一条 `type` 为 `text` 的内容并解析为 JSON，再校验为对象。

- 引用格式或链不支持：抛出带 `OBJECT_INVALID_REF` 的错误。
- 上游 `isError`：抛出错误；消息命中支付、402、API Key、未授权、额度等关键词时带 `OBJECT_AUTH_REQUIRED`，否则保留上游错误消息。
- 上游响应为空、不是 JSON 或不是对象：抛出 `OBJECT_INVALID_RESPONSE`。
- 上游调用抛异常：转为 `OBJECT_UPSTREAM_UNAVAILABLE`。

## 上游、部署与凭据

- 上游 MCP 端点：`https://apexfaucet.xyz/api/mcp/evm`，使用 Streamable HTTP。
- 本包不安装依赖、不启动本地桥接进程。将 `index.mjs`、`asg-extension.json`、`gateway.yaml` 交给网关加载，并把 `gateway.yaml` 的 `search.sources` 与 `extensions` 合并进网关配置。
- 两个原生工具各绑定一个私有 `adapter_only` 实例；`extensions` 键与适配器 ID 完全一致，`mcp_sources` 均属于 `search.sources`。
- 凭据：上游按调用付费，也支持预付 API Key。适配器通过 `X-API-Key: env:APEX_API_KEY` 传递 `apx_...` 密钥，部署时设置环境变量 `APEX_API_KEY`；仓库中不包含任何实际密钥。未配置密钥时，若上游返回支付要求，适配器以 `OBJECT_AUTH_REQUIRED` 报错。网关不负责 x402 钱包签名，因此不能把 x402 按次支付视为本适配器可用。
- 上游 README 提到免费每日预览接口，但它是独立 HTTP GET 接口，不是 `ctx.mcp.call` 可调用的 MCP 工具，本适配器未使用。

## 证据边界与未实测情况

- 节选材料只有服务注册信息和说明文档，没有 `tools/list` 结果或两个工具的输入 Schema。`contract_audit`、`token_rug_gate` 的工具名来自文档；`token`、`chain` 参数名来自文档给出的免费 HTTP 调用示例；`contract_audit` 的 `address`、`chain` 参数名按文档中的工具语义推定。
- 未在真实凭据下调用验证，也未验证 `/api/mcp/evm` 这个聚焦端点是否同时列出 `token_rug_gate`。若实际工具 Schema 或端点工具集不同，应以线上 `tools/list` 为准调整 `index.mjs` 和 `gateway.yaml`。
- 材料没有给出事件日志解码、ENS、Gas 报价等具体工具名及参数 Schema，因此未实现 `log`、`event`、`price`、`model` 等对象；也没有可核实的搜索工具，故 `provides` 为空且不导出 `engine`。
- 缺少上游响应样例，`data` 内部字段结构未做断言，只保留上游对象；调用方应自行检查字段。
