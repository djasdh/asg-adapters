# cartaregistada.pt 适配器（cartaregistada-pt-9c625e47）

## 上游与地址

- 上游：`cartaregistada.pt`，葡萄牙 CTT 纸质信函服务，不是电子邮件服务。
- MCP 地址：`https://conta.cartaregistada.pt/mcp`
- 传输：Streamable HTTP（JSON-RPC 2.0，POST，无状态）。
- 来源版本：`1.0.1`，仓库 `Talhabestaz/cartaregistada-mcp`，修订 `7a7cb9e148cbe514ed9b43e47bda3704ca3073ed`。

## 已实现对象

只读适配以下三个无参数列表型原生工具，地址固定，可直接冷启动：

| 对象地址 | 原生工具 | 内容 |
|---|---|---|
| `cartaregistada-pt-9c625e47@senders` | `remetentes` | 已保存寄件人及默认寄件人 |
| `cartaregistada-pt-9c625e47@letters` | `cartas` | 最近的信件列表，最近优先，上游每页最多 50 封 |
| `cartaregistada-pt-9c625e47@batches` | `lotes` | 最近的批量寄信任务及状态、数量 |

适配器不编造字段、不把错误当数据、不调用任何写工具。上游返回的 `structuredContent` 或文本 JSON 会原样放入对象的 `data`；由于材料未提供响应字段 Schema，对象 Schema 为通用 `object`。

## 未实现能力及原因

材料只提供了工具名称和说明，没有提供 `orcamento`、`localidade_do_codigo_postal`、`estado_da_carta`、`estado_do_lote` 的输入参数名和响应 Schema。为避免猜测接口，未为单封信件、单个批次、报价或邮编查询生成独立地址。`enviar_carta`、`enviar_lote` 会创建订单或批次，属于写操作，始终不调用。

## 凭据与授权要求

上游使用 OAuth 2.1（动态客户端注册与 PKCE S256），必须有 cartaregistada.pt 账户并完成授权。没有公开的匿名读取接口。

网关片段通过请求头 `Authorization: env:CARTAREGISTADA_AUTHORIZATION` 传递凭据；环境变量的值应为 `Bearer <access_token>`，令牌由具备 OAuth 能力的 MCP 客户端取得并在网关外刷新。若网关自身支持该上游的 OAuth 流程，也可由网关完成授权，但仍需保证请求携带有效令牌。缺少、过期或权限不足的令牌会返回 `OBJECT_AUTH_REQUIRED`。仓库和本说明不包含实际凭据。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 0.6.2 的扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，并为三个原生工具保留各自的 `mcp_sources` 实例。
3. 配置 `CARTAREGISTADA_AUTHORIZATION` 环境变量。
4. 通过固定对象地址读取数据。

## 未实测情况

当前没有可用的 cartaregistada.pt 账户和 OAuth 令牌，以上调用未在真实上游上联调。`remetentes`、`cartas`、`lotes` 按无必需参数、传入空对象 `{}` 的方式调用；这是依据工具说明做出的最小调用假设。若账户令牌无效、工具要求额外参数或上游返回非 JSON 内容，适配器会明确报错，而不会生成占位数据。
