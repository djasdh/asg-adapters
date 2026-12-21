# crypto-news-feed-86be28fc

## 上游

- 服务：Crypto News Feed API（`io.github.Br0ski777/crypto-news`）
- 仓库：https://github.com/Br0ski777/crypto-news-x402
- MCP 地址：https://crypto-news.api.klymax402.com/mcp
- 唯一使用的工具：`crypto_get_latest_news`
- 已确认参数：`limit`（默认 20，最大 100）、`token`（可选，代币符号，如 BTC、ETH、SOL）
- 已确认响应：`articles` 文章数组及 `total`；文章包含 `title`、`url`、`source`、`publishedAt`、`sentiment`、`mentionedTokens`、`category`

适配器只实现一个对象类型 `news`，固定读取最近 20 条新闻：

- `crypto-news-feed-86be28fc@news=latest`：读取最近加密新闻。
- `crypto-news-feed-86be28fc@news=token:BTC`：按代币符号筛选，符号会被转为大写。

文章是快照中的行内数据，没有独立地址。上游没有按文章 ID 或 URL 查询的工具，因此不为单篇文章生成引用。上游文档未提供任意关键词搜索能力，本适配器不声明 `search`。

## 地址与部署

- 地址：https://crypto-news.api.klymax402.com/mcp
- 部署方式：远端 MCP，无本地进程，无环境变量。
- `gateway.yaml` 按 ASG 0.6.2 的远端写法配置为 `type: http`。
- 上游注册信息将远端标注为 `sse`。网关是否允许以 `http` 传输连接该 SSE 端点，需要在目标环境中实测确认。

## 凭据与付费要求

- 不需要 API Key，也不需要注册账号。
- 每次调用定价 0.005 美元，通过 x402 支付，网络为 Base L2，资产为 USDC。上游还说明可由 x402 感知客户端完成 402 挑战签名后重试。
- 本配置不包含任何钱包私钥或支付凭据。若运行环境的 MCP 客户端不支持 x402 支付，工具调用可能因付款要求失败；适配器会把这类上游错误标记为 `OBJECT_PAYMENT_REQUIRED`。
- 请使用具备 x402 支付能力的运行环境，或自行在受信任的调用层完成支付；不要把私钥写入 YAML、仓库或提示词。

## 未实测情况

当前材料未附可用的支付凭据，也未执行线上调用，因此以下内容未经实测：

- 网关以 `type: http` 连接上游 SSE 地址的兼容性。
- x402 支付挑战、签名、重试在网关中的实际行为。
- 上游线上响应的字段形态与示例是否完全一致。
- 代币筛选对大小写、未知符号及空结果的具体表现。
- 上游文章数量及内容随时间变化；`total` 缺失时，适配器使用本次返回的文章数。
- 网络错误或上游不可达时的超时表现。
