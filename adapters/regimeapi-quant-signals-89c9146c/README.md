# RegimeAPI 宏观与加密体制适配器

适配器 ID：`regimeapi-quant-signals-89c9146c`。

## 业务能力

本适配器只对外提供两类原子能力：

1. **一次搜索返回候选**：根据查询词读取上游的加密资产趋势与 FRED 宏观信号，过滤后返回可解析的对象引用。
2. **按 ref 读取指定对象**：支持直接读取 BTC/ETH 加密资产趋势对象，以及美国宏观数据对象。已知 ref 可冷启动读取，不依赖之前的搜索或会话。

未暴露上游的其余工具，例如综合体制、市场简报、美联储流动性、CFTC 持仓、SEC EDGAR、历史归档、触发器和拥挤度告警。需要这些能力时应单独建模，而不是通过本适配器猜测或复用不相关对象。

## 业务输入

### 搜索

- 输入：查询字符串 `query`，可选 `recallLimit`。
- 示例查询：`BTC-USD 趋势`、`ETH 波动率`、`美国宏观 VIX 信用利差`、`macro`。
- 查询为空时直接返回空结果，不访问上游。

### 对象读取

- `regimeapi-quant-signals-89c9146c@crypto=BTC-USD`
- `regimeapi-quant-signals-89c9146c@crypto=ETH-USD`
- `regimeapi-quant-signals-89c9146c@macro-data=us`

地址由网关按首个 `@` 分发，`resolve` 接收 `crypto=...` 或 `macro-data=...` 部分。交易对大小写不敏感，但只接受上游文档列出的 `BTC-USD` 和 `ETH-USD`；未知交易对返回 `OBJECT_NOT_FOUND`，无法识别的地址返回 `OBJECT_INVALID_REF`。

## 业务输出

### 搜索结果

成功时返回：

- `ok: true`
- `latencyMs`
- `results: [{ ref, text }]`

`ref` 是可直接交给对象读取的完整地址；`text` 是单行候选说明，包含来自上游的实际信息，不会用换行拆成多个候选。

上游不可用或返回错误时返回：

- `ok: false`
- `latencyMs`
- `error: { kind: 'api', message }`

搜索会并行尝试两个上游读取；若至少一个成功，则仍可返回已成功来源的候选，若全部失败则返回错误。

### 对象读取结果

成功时返回 `{ type, data }`：

- `type: "crypto"`：`data` 为上游 `get_crypto_regime` 指定交易对的实际返回内容，包含趋势状态、200 日均线、90 日回撤、30 日已实现波动率及相关元数据。
- `type: "macro-data"`：`data` 为上游 `get_macro_signals` 的实际返回内容，包含 FRED 10Y/2Y 收益率、10Y-2Y 利差、HY OAS 信用压力 z-score、VIX、联邦基金利率及宏观体制评分等。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 参数 | 中间转换 |
| --- | --- | --- | --- |
| 搜索加密候选 | `get_crypto_regime` | `{}` | 从返回的 `assets` 中读取 `BTC-USD`、`ETH-USD`，压缩为单行候选文本并生成 `crypto=<pair>` 引用 |
| 搜索宏观候选 | `get_macro_signals` | `{}` | 将实际返回内容压缩为单行候选文本，生成 `macro-data=us` 引用 |
| 读取加密对象 | `get_crypto_regime` | `{ pair: "BTC-USD" }` 或 `{ pair: "ETH-USD" }` | 校验并规范化交易对，直接返回指定对象数据 |
| 读取宏观对象 | `get_macro_signals` | `{}` | 将 `macro-data=us` 映射到无参数的上游读取 |

MCP 返回内容优先读取 `structuredContent`；若不存在，则解析 `content` 中的文本 JSON。上游 `isError` 或无法解析的内容会作为失败处理，不会被当成对象数据。

## 部署

将以下四个文件放在同一扩展包目录中：

- `asg-extension.json`
- `index.mjs`
- `gateway.yaml`
- `README.md`

`gateway.yaml` 使用 RegimeAPI 文档提供的无鉴权 Streamable HTTP 端点 `https://regimeapi.com/mcp`，分别绑定 `get_crypto_regime` 和 `get_macro_signals` 两个原生工具。扩展键严格使用适配器 ID `regimeapi-quant-signals-89c9146c`，并声明两个来源均在 `mcp_sources` 中。部署后需要由网关加载该扩展包并允许访问 `https://regimeapi.com/mcp`。

## 凭据要求

上游公开文档声明 `/v1/*` 和托管 MCP 端点为零鉴权、无需 API Key。因此 `gateway.yaml` 不包含任何凭据，也不使用 `Authorization` 头。若未来上游要求认证，必须在网关中使用环境变量占位符配置，不能把实际密钥写入文件。

## 未实测情况与限制

本次生成依据仓库中的 `README.md`、`mcp_server.py`、`client.py`、`server.json` 和任务提供的配置证据实现，未在生成环境中实际请求在线 MCP 端点，因此未对实时响应、字段具体形态和网络可达性进行端到端实测。

实现依赖上游文档描述的 `get_crypto_regime`、`get_macro_signals` 工具名及参数，以及 `/v1/crypto` 返回 `assets` 的结构。搜索是对这两个上游读取结果的本地过滤，不是上游全文搜索，也不覆盖未绑定的其他 RegimeAPI 工具。RegimeAPI 是研究性风险信号，不是实时行情或投资建议。
