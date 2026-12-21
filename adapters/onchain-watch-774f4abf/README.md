# OnChain Watch 适配器

适配器 ID 为 `onchain-watch-774f4abf`，对接上游 OnChain Watch。

## 上游与地址

- 上游项目：`Open-Agent-Utilities/onchainwatch-api`
- 上游名称：OnChain Watch
- MCP 地址：`https://digital-asset-mart.org/mcp`
- 传输方式：Streamable HTTP，由网关以 `type: http` 接入
- 上游版本：`1.10.8`

## 凭据要求

- `initialize` 与 `tools/list` 公开，但工具调用需要产品密钥。
- 密钥通过邮箱验证免费申请：先请求 `POST https://digital-asset-mart.org/keys/self-serve`，再调用 `/keys/self-serve/confirm` 完成确认。
- 部署时必须设置环境变量 `ONCHAIN_WATCH_API_KEY`，值为完整授权头内容，例如 `Bearer <api_key>`。
- 仓库中不包含任何实际密钥。未设置或密钥无效时，适配器会抛出 `OBJECT_AUTH_REQUIRED`。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 放入扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，并把 `ONCHAIN_WATCH_API_KEY` 注入网关运行环境。
3. 网关通过两个 `mcp_sources` 实例分别绑定 `ocw_price` 与 `ocw_crypto`，不需要 npm 包或其他本地进程。

## 对象与地址

- `onchain-watch-774f4abf@price=<symbol>`：调用 `ocw_price`，参数为 `{ symbol }`。示例：`onchain-watch-774f4abf@price=BTC`。
- `onchain-watch-774f4abf@crypto=<asset_id>`：调用 `ocw_crypto`，参数为 `{ id }`。示例：`onchain-watch-774f4abf@crypto=bitcoin`。

地址解析、参数归一化和上游错误映射均在适配器内部完成。适配器只调用只读查询工具，不调用 `ocw_depeg_watch`、`ocw_depeg_evaluate` 等可能产生写入或状态变化的工具。冻结的文档摘录没有列出 DepegGuard 事件查询之外的完整工具 Schema，因此本适配器不虚构 `document` 对象，也不伪造 watch_id 或事件 ID。

## 未实测说明

- 当前环境未设置 `ONCHAIN_WATCH_API_KEY`，且交付过程未访问网络，因此价格与资产工具的实际参数名、返回字段及错误文本均未实测。
- 代码按 `ocw_price` 接收 `symbol`、`ocw_crypto` 接收 `id` 的假设编写；若上游真实 Schema 不同，需要按实际工具定义调整参数映射。
- 文档明确说明工具调用必须携带 Bearer 密钥，因此没有无凭据可成功读取的业务对象示例。
