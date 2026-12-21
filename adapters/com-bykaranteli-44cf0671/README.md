# com-bykaranteli-44cf0671

ByKaranteli 加密衍生品市场数据适配器，将 ByKaranteli MCP 的只读行情数据板封装为可独立寻址的 `crypto` 对象。

## 上游

- 仓库：https://github.com/bykarantelicom/bykaranteli-mcp
- 托管 MCP 地址：https://mcp.bykaranteli.com/ （Streamable HTTP）
- npm 包：`bykaranteli-mcp`（上游 registry 记录版本 1.1.16，仓库 package.json 为 1.1.17；本适配器直接使用托管地址，不依赖本地包版本）
- 数据来源：bykaranteli.com 的公开 JSON API，覆盖多交易所加密衍生品数据

## 凭据要求

上游所有工具调用都需要账户密钥（`bk_` 开头）。托管端点通过请求头 `x-api-key` 传入，网关配置中以 `env:BYKARANTELI_API_KEY` 占位，部署时需设置同名环境变量。免费密钥可在 https://bykaranteli.com/dashboard/api 获取；免费额度为每分钟 30 次、每月 15,000 次，付费计划提高速率并解锁更多数据深度。上游返回 429 时应遵循 `retry-after`。

连接和列出工具不需要密钥，但实际读取数据需要；未设置密钥时 `resolve` 会抛出 `OBJECT_AUTH_REQUIRED`。

## 部署

`gateway.yaml` 中每个上游原生工具绑定一个独立的 `mcp` 实例（`adapter_only: true`），全部通过 `https://mcp.bykaranteli.com/` 的 HTTP 传输访问，并归入扩展 `com-bykaranteli-44cf0671` 的 `mcp_sources`。部署前设置：

```bash
export BYKARANTELI_API_KEY=...
```

## 对象与寻址

仅声明 `crypto` 类型，地址格式为 `com-bykaranteli-44cf0671@crypto=<board>`，`<board>` 取以下数据板之一，每块对应一个上游只读工具：

| board | 上游工具 | 内容 |
|---|---|---|
| `market_indices` | `get_market_indices` | 恐惧贪婪指数、BTC 市占率 |
| `funding_heatmap` | `get_funding_heatmap` | 各币种资金费率 |
| `funding_arbitrage` | `get_funding_arbitrage` | 跨交易所资金费率套利 |
| `pressure_scores` | `get_pressure_scores` | 杠杆拥挤度/压力评分 |
| `top_movers` | `get_top_movers` | 持仓量、资金费率异动榜 |
| `liquidations` | `get_liquidations` | 爆仓数据 |
| `liquidation_leaderboard` | `get_liquidation_leaderboard` | 爆仓排行与时段分布 |
| `insurance_funds` | `get_insurance_funds` | 交易所保险基金 |

每个数据板返回上游完整原始响应，行内记录不单独生成引用。

## 未实测与限制

- 节选未包含任何工具的输入 Schema，因此所有调用均以空对象 `{}` 发起，依赖上游工具的默认行为；本适配器未使用真实密钥实际执行过读取。
- 未提供搜索参数映射的可靠证据，故未声明 `search` 能力。
- 上游存在 ETF 流向及账户类（告警、自选列表）工具，但节选中未给出其工具名与参数 Schema，且账户类含写操作，故未实现 `etf`、`user` 对象。
- 上游工具对币种、时间窗口等可能有可选筛选参数，本适配器未暴露这些参数以避免猜测接口；如需按币种查询，应先取得对应工具 Schema 再扩展。
- 若免费账户无法访问某数据板或某工具要求必填参数，上游会返回工具错误，适配器将其作为读取失败暴露，不会伪造数据。
