# Web3Text & Feed x402 适配器

## 上游与身份

- 上游服务：Web3Text & Feed x402 — Web-to-Markdown, RSS & Crypto Sentiment MCP。
- 上游仓库：`nguyenhuuthang1206-byte/web3-text-feed-x402`（仅作来源标识，不代表 GitHub 平台登录）。
- MCP 地址：`https://web3-text-feed-x402.pulse-x402-gateway.workers.dev/mcp`（Streamable HTTP，JSON-RPC 2.0）。
- 适配器 ID：`web3text-feed-x402-web-to-markdown-r-350a760d`，与上游项目名、GitHub/RSS 平台身份分开。
- 领域：金融/内容情报；数据来源涉及 RSS 订阅源与公开 GitHub 仓库，均为只读查询。

## 对象与调用映射

以下对象均通过 `ctx.mcp.call` 只读调用上游工具，不发起任何写操作：

| 对象类型 | 地址格式 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `page` | `web3text-feed-x402-web-to-markdown-r-350a760d@page=<URL 编码的 HTTPS 地址>` | `web_to_markdown` | 公开网页转 Markdown |
| `rss-feed` | `web3text-feed-x402-web-to-markdown-r-350a760d@rss-feed=<URL 编码的 HTTPS 地址>` | `feed_parse` | RSS 2.0/Atom 源解析为 JSON 条目 |
| `crypto` | `web3text-feed-x402-web-to-markdown-r-350a760d@crypto=fear-greed` 或 `...@crypto=fear-greed;days=30` | `crypto_fear_greed` | 恐惧与贪婪指数，`days` 取值 1–30，省略时默认 7 |
| `repository` | `web3text-feed-x402-web-to-markdown-r-350a760d@repository=honojs/hono` | `github_repo_intel` | 公开 GitHub 仓库指标 |

网页与订阅源地址需先做 `encodeURIComponent` 编码；仓库地址直接写 `owner/repo`。

## 凭据与付费条件

- 上游按次调用收费（x402 协议，USDC 结算，支持 Base 与 Solana 网络）：网页转 Markdown 与 GitHub 仓库情报约 `$0.002`/次，RSS 解析与恐惧与贪婪指数约 `$0.001`/次；`GET /`、`/v1/health`、`/.well-known/x402.json`、`/openapi.json` 以及 MCP 工具发现免费。
- 业务工具调用需要客户端按 x402 要求附带支付签名（如 `PAYMENT-SIGNATURE` 请求头）。本适配器和 `gateway.yaml` 不包含钱包私钥、支付签名或任何实际凭据，也无法在静态配置里生成逐次支付头。
- 若网关或 MCP 客户端未内置 x402 支付能力，调用将得到 HTTP 402 / 支付相关错误；适配器会识别错误文本中的 `402`、`payment`、`x402`、`usdc` 并将其映射为 `OBJECT_AUTH_REQUIRED`，不会返回伪造数据。
- 其他失败：`404/not found` 映射为 `OBJECT_NOT_FOUND`，上游 `ok:false` 或响应结构不符映射为 `UPSTREAM_ERROR`，地址格式不合法映射为 `OBJECT_INVALID_REF`。
- 由于四个业务工具均需付费，不存在无凭据即可成功读取业务数据的公开示例；manifest 中的 examples 是合法调用地址，实际返回数据需满足上述支付条件。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入同一适配器插件目录。
2. 将 `gateway.yaml` 片段合并进 ASG 网关配置：四个 `search.sources` 均为远端 HTTP MCP 绑定，扩展键为适配器 ID。
3. 无需 `npx` 或本地进程，适配器本身无 npm 依赖；网关需支持 `type: http` 的 MCP 传输。
4. 若网关不负责 x402 支付，请在上游 HTTP 传输层由支持 x402 的客户端/代理完成逐次支付，再接入本适配器。

## 未实测说明

- 未在真实 x402 支付环境和有效凭据下进行端到端实测，未验证付费调用成功后的完整响应。
- MCP 工具名 `web_to_markdown`、`feed_parse`、`crypto_fear_greed`、`github_repo_intel` 及输入参数来自上游 README 与 `src/index.js` 中声明的工具名和 REST 输入示例；工具级参数结构未由实时 `tools/list` 核验。
- 响应字段依据源码中的输出示例和描述推断，解析时对 `ok`、`markdown`、`items`、`current`、`full_name` 等关键字段做了校验，其余字段按原样返回。
- 错误分类依赖上游返回文本中的状态码/支付关键词，具体错误文案以实际网关为准。
