# TILLA 市场数据适配器

- 适配器 ID：`tilla-market-data-on-one-clock-95b03d97`
- 上游：TILLA MCP，注册名 `io.github.TillaCrypto/tilla-mcp`，版本 `2.2.0`
- 上游仓库：https://github.com/TillaCrypto/tilla
- 托管地址：https://mcp.tillacrypto.com/mcp（Streamable HTTP）
- 调用范围：仅通过 `ctx.mcp.call` 只读调用 `tilla_markets` 和 `tilla_latest`

## 部署

将 `gateway.yaml` 合并到网关配置即可。两个内部 MCP 源都指向托管的 `https://mcp.tillacrypto.com/mcp`，不需要本地安装或启动进程。若需要自托管，上游提供 PyPI 包 `tilla-mcp` `2.2.0`，但本适配器当前不依赖本地包。

## 凭据要求

- `tilla_markets` 属于公开工具，不需要 API Key。`market` 对象和搜索能力可在未配置密钥时工作。
- `tilla_latest` 用于 `quote` 与 `series` 对象，需要 TILLA API Key。网关通过请求头 `X-API-Key: env:TILLA_API_KEY` 传入；在网关环境中设置 `TILLA_API_KEY` 为实际密钥即可，不要写入配置文件。
- 上游文档说明可用 `tilla_free_key` 获取免费密钥，本适配器不会自动申请、保存或输出密钥。
- 缺少或无效密钥时，`quote`、`series` 的解析返回 `OBJECT_AUTH_REQUIRED`。

## 对象

| 类型 | 示例 ref | 是否需要密钥 | 说明 |
|---|---|---|---|
| `market` | `tilla-market-data-on-one-clock-95b03d97@market=btc` | 否 | 公开市场目录条目，包含 id、名称、分类、关联市场及上游原文；`links` 给出关联市场引用 |
| `market` | `tilla-market-data-on-one-clock-95b03d97@market=NVDA` | 否 | 股票市场条目 |
| `quote` | `tilla-market-data-on-one-clock-95b03d97@quote=coins:btc` | 是 | 通过 `tilla_latest` 读取指定市场的最新报价；`kind` 支持 `coins`、`stocks`、`futures` |
| `quote` | `tilla-market-data-on-one-clock-95b03d97@quote=stocks:NVDA` | 是 | 股票最新报价 |
| `series` | `tilla-market-data-on-one-clock-95b03d97@series=btc_etf_flow` | 是 | 通过 `tilla_latest` 读取命名序列的最新值，可用于 ETF 资金流、宏观或链上等已命名序列 |

## 搜索

搜索入口为 `gateway.search:tilla-market-data-on-one-clock-95b03d97`。它只搜索 `tilla_markets` 返回的公开市场目录，按市场 id、名称、分类和关联市场匹配，返回可直接解析的 `market` 引用；不搜索历史行情或命名序列。

宏观数据目前只能通过 `series=<序列 ID>` 读取最新值，前提是已知序列 ID 并配置密钥；由于提供的材料没有给出宏观序列的公开搜索清单和完整窗口工具 Schema，本适配器没有实现宏观搜索或历史区间下载。

## 未实测说明

本次交付未连接真实上游执行验证。实现依据所给 TILLA README、注册表元数据和工具说明，并对目录字段、报价响应形状做了兼容解析。若上游实际 MCP 参数或响应结构发生变化，需要按真实返回调整解析逻辑。
