# December1st Insider Trades 适配器

## 上游
- 名称：December1st Insider Trades（`io.github.december1st/handora-insiders`）
- 仓库：https://github.com/december1st/handora （revision `0440f22212df62b27ec36e797b7cf6c8253b2454`）
- 远端 MCP 地址（streamable HTTP）：`https://www.gethandora.com/house/insiders/mcp`
- 说明：提供单只美股的内部人买入与卖出（SEC Form 4）数据，含汇总与申报链接。

## 部署
- 纯远端适配：`gateway.yaml` 直接以 HTTP 传输连接上游，无需本地进程或 npm 包。
- 仅绑定一个上游工具实例 `december1st_insider_trades`，扩展键为 `december1st_insider_trades_44039a9d`，与 manifest 的 `id` 一一对应。
- 不提供 `search` 能力：现有证据未包含上游工具清单或搜索接口，因此未声明搜索引擎，也未暴露任何可搜索入口。

## 对象与寻址
- 仅声明 `stock` 一种对象，地址格式 `december1st-insider-trades-44039a9d@stock=<美股代码>`，例如 `...@stock=AAPL`。
- 已知 ref 可直接冷启动 `resolve`，不依赖历史 search、工具列表、会话或对话。
- 上游返回的 Form 4 申报链接作为数据内字段保留在 `stock` 对象中，不单独生成 filing 引用（没有可验证的按申报编号读取的工具）。

## 凭据与费用
- 该服务按次计费（说明为 1c USDC，基于 Base 的 x402 支付），通常需要调用方完成 x402 支付握手；无免费匿名读取的已证实路径。
- 未配置任何 API Key 环境变量；若上游在未支付时返回错误，适配器会归类为 `OBJECT_AUTH_REQUIRED`。
- 不包含任何实际凭据。

## 未实测与推断项
- 上游 MCP 的工具名（本适配器使用 `insider_trades`）、入参字段名（`ticker`）以及响应结构均未在给定材料中给出，系依据服务标题与描述推断，尚未实测。
- 若实际工具名或参数不同，请同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的 `TOOL` 及调用参数；响应字段以 `stock` 对象的 `data` 原样透传，未做字段级假设。
- 未验证支付流程、限流、超时与错误文案；错误分类基于文本正则，可能与上游实际措辞存在偏差。
- 本适配器只读，不调用任何写入类工具。
