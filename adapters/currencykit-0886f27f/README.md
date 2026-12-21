# CurrencyKit 汇率适配器（currencykit-0886f27f）

本扩展只提供一个原子业务对象：`exchange-rate`，表示欧洲央行（ECB）欧元参考汇率中的一个货币对汇率。不逐个暴露上游的 `/convert`、`/timeseries`、`/currencies` 等工具；货币换算、时间序列拼接、币种筛选和组合分析由 Agent 在 Python 中基于汇率对象完成。

上游没有面向自然语言的搜索接口，因此本包不声明 `provides: ["search"]`，也没有搜索运行时。

## 业务输入

对象地址格式：

```text
currencykit-0886f27f@exchange-rate=<BASE>:<QUOTE>[:<YYYY-MM-DD>]
```

- `BASE`：基准货币，三位 ISO 4217 代码，大小写不敏感，输出规范化为大写。
- `QUOTE`：报价货币，三位 ISO 4217 代码，大小写不敏感，输出规范化为大写；不能与 `BASE` 相同。
- 省略日期：读取最新 ECB 参考汇率。
- 指定日期：格式 `YYYY-MM-DD`，必须是 `1999-01-04` 或之后的有效日期。若该日期是周末或 ECB 假日，上游会使用该日期或之前最近一个 ECB 工作日的汇率。

可用示例：

- `currencykit-0886f27f@exchange-rate=EUR:USD`：最新 EUR/USD。
- `currencykit-0886f27f@exchange-rate=EUR:USD:2024-01-02`：指定日期的 EUR/USD；如当天没有报价，则使用之前最近 ECB 工作日。

## 业务输出

`resolve` 返回：

```js
{
  type: "exchange-rate",
  data: {
    base: "EUR",
    quote: "USD",
    rate: 1.2345,
    date: "YYYY-MM-DD",
    requestedDate: "YYYY-MM-DD", // 仅历史查询返回
    source: "...",              // 上游来源说明，可能为 null
    note: "..."                 // 上游说明，可能为 null
  },
  links: {                      // 仅历史查询返回
    latest: {
      ref: "currencykit-0886f27f@exchange-rate=BASE:QUOTE",
      text: "BASE/QUOTE 最新 ECB 参考汇率"
    }
  }
}
```

`rate` 表示 1 单位 `base` 可兑换多少单位 `quote`。`date` 是实际采用的 ECB 参考汇率日期；历史查询的 `requestedDate` 是调用者请求的日期。

`links.latest` 只是指向最新汇率的链接，不会在解析历史对象时预取最新数据。对象是单个汇率，不存在集合分页。

## 上游工具与中间转换

本包使用两个只读上游 MCP 工具：

| 本包用途 | 上游 MCP 工具 | 上游 REST 路由 | 传给上游的参数 | 转换 |
|---|---|---|---|---|
| 读取最新汇率 | `currencykit_latest` | `GET /latest` | `base`、`symbols`（仅报价货币） | 从响应 `rates[quote]` 取出汇率，构造 `exchange-rate` 对象 |
| 读取指定日期汇率 | `currencykit_historical` | `GET /historical` | `date`、`base`、`symbols`（仅报价货币） | 保留上游 `requested_date` 为 `requestedDate`，从 `rates[quote]` 取出汇率，并附加 `links.latest` |

工具名依据仓库 `mcpserver.py` 的 `<kit>_<path>` 命名规则及 `currencykit` 路由推导。调用结果优先读取 MCP 的 `structuredContent`；若不存在，则解析 `content[0].text` 中的 JSON。解析后校验 `base`、`date`、`rates` 和 `rates[quote]`，不会伪造汇率或日期。

错误处理：

- `OBJECT_INVALID_REF`：地址格式错误、基准与报价相同、日期格式或范围无效，或上游明确拒绝参数。
- `OBJECT_NOT_FOUND`：该日期没有 ECB 汇率、该日期不提供所请求的货币，或响应中缺少目标汇率。
- `OBJECT_AUTH_REQUIRED`：缺少或无效的 RapidAPI 密钥，或上游返回未授权/禁止访问。
- `OBJECT_UPSTREAM_ERROR`：网络失败、非 JSON 响应、响应结构与请求不一致等上游错误。

## 部署与凭据要求

- 将四个文件作为 V1 扩展包加载；`asg-extension.json` 的 `entry` 指向 `index.mjs`。
- 网关配置中，`search.sources` 提供两个私有 MCP 源：`currencykit_latest` 和 `currencykit_historical`；`extensions.currencykit-0886f27f.mcp_sources` 必须保留这两个值。
- 上游为 RapidAPI 托管的 Streamable HTTP MCP：
  - URL：`https://currencykit-ecb-exchange-rates-currency-converter.p.rapidapi.com/mcp`
  - 请求头 `X-RapidAPI-Host`：`currencykit-ecb-exchange-rates-currency-converter.p.rapidapi.com`
  - 请求头 `X-RapidAPI-Key`：由网关环境变量 `CURRENCYKIT_RAPIDAPI_KEY` 提供
- 需要在 RapidAPI 订阅 CurrencyKit API（registry 信息说明有免费套餐），并从 RapidAPI 获取密钥，写入网关运行环境的 `CURRENCYKIT_RAPIDAPI_KEY`。仓库中的其他代理密钥或占位符不能替代该订阅密钥。
- 没有可用的无凭据实际示例：虽然 MCP 的发现接口可能开放，但读取汇率数据的 `tools/call` 需要有效 RapidAPI 订阅。部署环境还需允许访问上述 RapidAPI 域名。
- 网关单个上游调用超时设置为 30000 ms。

## 未实测情况

本包在编写环境中未使用真实 `CURRENCYKIT_RAPIDAPI_KEY` 对线上端点进行实测，也未把任何实际凭据写入文件。实现依据包括：registry 中的远端 URL 与必需请求头、`currencykit/main.py` 中的 `/latest` 与 `/historical` 行为、`mcpserver.py` 中的 MCP 工具生成与响应封装规则，以及 `openapi/currencykit.json` 的接口描述。示例中的 EUR、USD 和日期 `2024-01-02` 依据 ECB 支持的币种与日期规则选取；如果线上数据源暂时不可用或密钥未正确配置，解析会返回上述错误，而不会返回伪造汇率。
