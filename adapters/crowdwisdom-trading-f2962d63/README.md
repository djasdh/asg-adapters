# CrowdWisdom Trading 适配器

适配器 ID：`crowdwisdom-trading-f2962d63`

## 上游

- 名称：CrowdWisdom Trading
- 仓库：https://github.com/CrowdWisdomTradingx402/crowdwisdomtrading-python
- MCP 地址：https://api.crowdwisdomtrading.com/mcp
- 传输方式：Streamable HTTP
- 使用的原生工具：
  - `get_crowd_sentiment_today(ticker)`
  - `get_crowd_sentiment_week(ticker)`

上游将专业交易者在多个公开渠道的观点聚合为 `ProCrowdSentimentScore`（-100 到 +100）和 `ProTraders`。适配器只暴露文档中列出的两个免费 MCP 工具，不调用付费接口，也不提供搜索能力。

## 对象与地址

对象类型：`sentiment`

地址格式：

```text
crowdwisdom-trading-f2962d63@sentiment=<cycle>:<ticker>
```

其中 `<cycle>` 为 `daily` 或 `weekly`，`<ticker>` 为上游支持的标的代码，例如 `NVDA`、`BTC-USD`、`GC=F`、`^SPX`。实现会将标的代码转为大写后传给上游。

示例：

```text
crowdwisdom-trading-f2962d63@sentiment=daily:NVDA
crowdwisdom-trading-f2962d63@sentiment=weekly:BTC-USD
```

返回数据保留上游响应字段，包括 `ticker`、`cycle`、`date`、`ProCrowdSentimentScore` 和 `ProTraders` 等。适配器会检查上游是否返回错误、响应是否为有效对象、是否包含情绪分数字段，并检查返回的标的和周期是否与请求一致。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一适配器目录。网关按 `gateway.yaml` 将两个原生工具分别绑定为 `cwt_sentiment_today` 和 `cwt_sentiment_week`，并仅通过 `crowdwisdom-trading-f2962d63` 扩展暴露给对象解析，不直接作为搜索源开放。

`resolve` 只通过 `ctx.mcp.call` 访问上游；日度地址调用 `get_crowd_sentiment_today`，周度地址调用 `get_crowd_sentiment_week`。

## 凭据与限制

- 两个免费情绪工具无需账号、API Key 或钱包私钥，网关配置中也没有认证请求头。
- 上游文档说明免费调用按 IP 分别限制为每天 50 次。
- 付费的共识、预测、CrowdMap 和历史数据接口未在本适配器中实现。
- 数据受 CrowdWisdom Trading API 条款约束，仅限个人或内部使用；禁止再分发、转发布或转售。

## 未实测情况

本适配器未对线上 MCP 服务进行实际调用验证。工具名称、标的写法和免费无凭据使用方式来自所给仓库 README；返回字段按 README 中展示的 JSON 结构校验。MCP 响应外层可能使用 `structuredContent` 或文本 JSON，代码对两者都做了处理，但真实响应包装形式、错误文本以及低覆盖标的的字段表现尚未在线确认。若上游实际响应缺少 `ProCrowdSentimentScore` 或使用不同字段名，适配器会明确报错而不是返回空壳数据。
