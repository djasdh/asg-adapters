# 美股技术面与财报日历适配器

## 上游与地址

- 上游服务：Stock Technicals & Earnings MCP（`xyz.do4/stocks`，版本 `0.1.0`）。
- 上游地址：`https://mcp.do4.xyz/stocks/mcp`，传输方式为 Streamable HTTP。
- 适配器标识：`stock-technicals-earnings-be8143c2`。
- 可寻址对象：
  - `stock-technicals-earnings-be8143c2@stock=<SYMBOL>`：美股行情与技术指标。
  - `stock-technicals-earnings-be8143c2@etf=<SYMBOL>`：ETF 行情与技术指标。
  - `stock-technicals-earnings-be8143c2@earnings=<SYMBOL>`：单只股票的财报日历。
- 代码仅大写规范化股票代码，不依赖先前的 search、会话或工具列表；已知代码可直接冷启动 `resolve`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录，并加载本文件的 `gateway.yaml` 片段。
2. `index.mjs` 为单文件 ESM，无第三方依赖，不需要构建步骤。
3. 网关会把 `ste_quote_be8143c2` 绑定到上游 `get_stock_technicals`，把 `ste_earnings_be8143c2` 绑定到上游 `get_earnings_calendar`；适配器只通过 `ctx.mcp.call` 调用这两个只读工具，不执行写操作。
4. 上游结果优先读取 `structuredContent`；若为空则解析首个文本内容块。对象数据保留上游字段，并补充顶层 `symbol`；上游返回数组时置于 `items`，仅返回纯文本时置于 `summary`。
5. 上游错误会转换为带 `code` 的异常；鉴权或权限错误映射为 `OBJECT_AUTH_REQUIRED`，未找到或无效代码映射为 `OBJECT_NOT_FOUND`，其他上游失败映射为 `OBJECT_UPSTREAM_ERROR`。

## 凭据要求

- 当前配置未注入任何凭据；上游注册信息也未声明认证方式，按公开远程 MCP 服务配置。
- 如果实际调用要求 API Key、Bearer Token 或其他鉴权，需要在网关中为两个 `http` transport 配置 `headers`，并使用 `env:变量名` 引用密钥；仓库和配置中不得写入实际凭据。

## 未实测与注意事项

- 未对上游进行实时联网验证，以上示例响应字段以真实调用为准。
- 上游公开元数据只给出了服务描述和远程地址，没有提供服务端工具清单及参数 Schema。本适配器依据描述使用了 `get_stock_technicals`、`get_earnings_calendar` 两个工具名，并按常规使用 `{ "symbol": "<代码>" }` 参数；上线前必须核对实际工具名和参数名，如有差异只需调整 `gateway.yaml` 的 `tool` 字段及 `index.mjs` 的调用参数。
- 财报日历工具是否支持按股票代码过滤、是否要求日期范围，尚未验证；若不支持，`earnings` 对象会返回上游错误，不应视为有效财报数据。
- 未实现加密货币、天气、空气质量、软件包、漏洞、宏观数据或其他注册信息中出现但服务描述未确认的平台能力，也未把推测字段固化为对象 Schema。
