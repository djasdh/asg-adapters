# mcp-e02ddf8e：台股題材與高股息适配器

## 身份与上游

- 平台身份：`registry:com.penguindriver/stock`（`com.penguindriver/stock`），台股題材與高股息 MCP。
- 适配器身份：`mcp-e02ddf8e`（manifest `id`、gateway `extensions` 键均为此值）。
- 上游 MCP 端点：`https://stock.penguindriver.com/mcp`，Streamable HTTP。
- 本适配器只通过 `ctx.mcp.call` 只读访问上游，不依赖先前的 search、工具列表、会话或对话。

## 业务输入

1. 搜索：调用 `gateway.search:mcp-e02ddf8e` 的 `search(query, options, ctx)`。`query` 为股票代号、股票/ETF 名称或题材关键词（中文/英文均可）；`options.recallLimit` 控制返回候选数，默认 20。
2. 对象读取：
   - `mcp-e02ddf8e@stock=<ticker>`：按股票代号读取 AI 題材股，例如 `mcp-e02ddf8e@stock=2330`。
   - `mcp-e02ddf8e@etf=<code>`：按 ETF 代码读取高股息 ETF，例如 `mcp-e02ddf8e@etf=0056`。
   - 已知 ref 可直接冷启动 `resolve`，无需先搜索。

## 业务输出

- 搜索：`{ ok: true, latencyMs, results: [{ ref, text }] }`；`text` 为单行摘要；失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 对象：`{ type: 'stock' | 'etf', data }`，`data` 为上游返回的该条记录。
- 错误：`OBJECT_INVALID_REF`（地址格式错误）、`OBJECT_NOT_FOUND`（代号不在上游列表）、`OBJECT_AUTH_REQUIRED`（上游要求认证）。
- 本适配器未提供 `links`，不预取任何关联对象；跨对象组合、筛选、分析由 Agent 自行完成。

## 上游工具与中间转换

| 网关私有源 | 上游工具（推断名） | 用途 | 中间转换 |
| --- | --- | --- | --- |
| `mcp_e02ddf8e_ai_theme_stocks` | `get_ai_theme_stocks` | 读取 AI 題材股列表 | 解析 `structuredContent` 或文本 JSON；从 `stocks/items/results/list/rows` 或嵌套 `data` 中取数组 |
| `mcp_e02ddf8e_high_dividend_etfs` | `get_high_dividend_etfs` | 读取高股息 ETF/配息列表 | 同上，取 `etfs/items/results/list/rows` 或嵌套 `data` |

- 股票代号兼容 `ticker/code/symbol/stock_id/id`；股票名称兼容 `name/stock_name/company/title`。
- ETF 代码兼容 `code/ticker/symbol/etf_code/id`；ETF 名称兼容 `name/etf_name/title`。
- `resolve` 按 ref 中的代号/代码在上游列表中精确匹配；匹配不到抛 `OBJECT_NOT_FOUND`，不取近似首项。
- 搜索并行读取上述两份列表，按代号、名称、题材/标签/配息字段匹配查询词，生成 `mcp-e02ddf8e@stock=...` / `mcp-e02ddf8e@etf=...` 候选并截断到 `recallLimit`；单行 `text` 会压缩换行。
- 节选中的 `datasets/`（二行程机车、AI 模型下架、2027 假日、AI 名词）属于其他子站，未用于本适配器。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展包目录。
2. `asg-extension.json` 为 V2 manifest，入口为 `index.mjs`。
3. 将 `gateway.yaml` 合并到网关配置：两个原生工具各绑定一个私有源，全部列入 `extensions.mcp-e02ddf8e.mcp_sources`。
4. 上游为远端 Streamable HTTP，无需本地进程或 npm 包。

## 凭据要求

- 站点公开说明为免费、无需金钥，本适配器未配置任何凭据。
- 若上游未来要求认证，只在 `gateway.yaml` 的 `transport.headers` 使用 `env:NAME` 占位（例如 `Authorization: "env:STOCK_MCP_TOKEN"`），不要把实际密钥写入文件或 README。

## 未实测情况与注意事项

- 提供的节选没有包含 `stock.penguindriver.com` 的 `tools/list`、参数 Schema 或真实响应样例；`get_ai_theme_stocks`、`get_high_dividend_etfs` 两个工具名及无参 `{}` 调用是依据站点公开说明的两类数据（台股 AI 題材股、高股息 ETF 配息）推断，**部署前必须以实际 `tools/list` 校对**。
- 未联网实测；`mcp-e02ddf8e@stock=2330`、`mcp-e02ddf8e@etf=0056` 使用真实台股代号，但其是否存在于上游当前列表未实测。
- 若上游实际工具名或参数不同，调整 `gateway.yaml` 的 `tool` 与 `index.mjs` 的 `SRC_*` 常量及调用参数；若返回数组键名不在兼容列表，扩展 `STOCK_KEYS` / `ETF_KEYS`。
- 上游若对列表工具要求必填参数（如题材、年份、期间），当前空参调用会返回错误，需按实际 Schema 补充参数转换。
- 数据授权与来源以 `stock.penguindriver.com` 站点说明为准；仓库中其他数据集的 CC BY 4.0 说明不自动适用于本适配器读取的 MCP 数据。
