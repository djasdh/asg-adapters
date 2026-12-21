# Portfolio Signals 单源适配器

## 上游

- 适配器 ID：`io-github-khizarshabir1-portfolio-si-2f186f7d`
- 上游项目：`KhizarShabir1/portfolio-signals-mcp`
- 上游 MCP 服务名：`io.github.KhizarShabir1/portfolio-signals`
- 数据来源：通过 `yfinance` 读取 Yahoo Finance 行情
- 远端地址：`https://portfolio-signals-mcp.fly.dev/mcp`
- 远端传输：Streamable HTTP
- 固定材料中的仓库修订：`6e4365f38528cd094ee096d1ff3dcda301e4bac3`

## 部署

`gateway.yaml` 将远端 MCP 地址绑定为三个独立上游实例，分别对应 `get_quote`、`get_technical_signals` 和 `weekly_digest`，全部设置为 `adapter_only: true`。不需要本地安装 Python 包。

上游材料同时提供了 PyPI 包 `portfolio-signals-mcp`，可用 `uvx portfolio-signals-mcp` 以 stdio 方式启动。本适配器未采用该方式，因为已提供可固定使用的远端 HTTP 地址；如远端不可用，可改用 stdio 配置，但这需要修改网关配置。

## 凭据要求

上游 README 声明数据来自 Yahoo Finance，无需 API 密钥。本适配器未配置认证头，也未使用任何实际凭据。实际远端服务是否要求额外认证、代理或网络出口，需在部署环境中确认。

## 对象与调用链

- `@price=<ticker>`：调用 `get_quote({ ticker })`，返回最新报价。
- `@stock=<ticker>`：调用 `get_technical_signals({ ticker })`，返回 RSI、MACD、SMA 50/200 等技术信号。
- `@portfolio=<ticker1>,<ticker2>,...`：调用 `weekly_digest({ tickers })`，返回组合周报。

示例：

```text
io-github-khizarshabir1-portfolio-si-2f186f7d@price=NVDA
io-github-khizarshabir1-portfolio-si-2f186f7d@stock=NVDA
io-github-khizarshabir1-portfolio-si-2f186f7d@portfolio=AAPL,MSFT,VOO
```

`price` 与 `stock` 对象会附带同一股票代码的交叉关联链接；`portfolio` 返回上游原始组合摘要，不额外推断各成分的链接。

股票代码会转为大写并进行格式校验。上游 `weekly_digest` 是批量工具，README 说明单个标的失败时其余结果仍会返回，失败项可能带 `error` 和 `error_type`；适配器保留该原始响应，不把批量结果中的单标的错误改写成整个对象失败。

`compare_tickers` 仅对给定股票列表按回报排序，不构成独立的行情、技术信号或组合对象，因此没有为其声明对象或搜索能力。本适配器不提供搜索。

## 未实测情况

本文档与配置基于给定材料编写，未对远端地址进行联网调用验证，也未验证实际返回字段、限流行为、批量规模限制或服务的长期可用性。适配器只校验上游返回的是对象或可解析的 JSON 对象，未硬编码上游响应字段名，以免对未提供的 Schema 作假设。
