# io-github-sebastianbo-financial-data-7494431b

## 1. 身份与范围

- 适配器 ID：`io-github-sebastianbo-financial-data-7494431b`
- 上游 MCP：`io.github.SebastianBO/financial-data`（Lic​ian，版本 `1.5.0`）
- 上游平台/仓库：GitHub 仓库 `SebastianBO/lician-platform`，数据来源包含 SEC EDGAR，并提供 npm 包与远端 MCP 端点。
- 适配器只暴露业务原子能力：一次搜索返回股票候选；一次对象读取返回 `stock`、`earnings` 对象或 `filing` 集合页。不在适配器内组合、筛选、分析或导出跨对象数据。

## 2. 业务输入

### 2.1 搜索能力

- 搜索运行时：`engine.id = gateway.search:io-github-sebastianbo-financial-data-7494431b`，`engine.name = io-github-sebastianbo-financial-data-7494431b`，`engine.group = gateway.search`。
- 输入：查询词 `query`，必填且非空，可传股票代码或公司名称。
- 选项：`recallLimit` 控制候选数量，默认 10，最大 50。
- 输出：单行 `text` 与 `ref` 候选；`ref` 可直接用于读取 `stock` 对象。搜索不预先读取候选详情。

### 2.2 对象地址

| type | 地址格式 | 示例 | 说明 |
| --- | --- | --- | --- |
| `stock` | `io-github-sebastianbo-financial-data-7494431b@stock=<ticker>` | `...@stock=AAPL` | 读取指定美股标的，`ticker` 会规范化为大写 |
| `earnings` | `io-github-sebastianbo-financial-data-7494431b@earnings=<ticker>` | `...@earnings=AAPL` | 读取指定标的的财报/每股收益数据 |
| `filing` | `io-github-sebastianbo-financial-data-7494431b@filing=<ticker>` 或 `...@filing=<ticker>/<accession>` | `...@filing=AAPL` | 读取该标的的 SEC 备案集合页；带 accession 时只返回匹配项 |

`ticker` 仅接受 `A-Z`、`a-z`、数字、`.`、`-`，长度 1 至 10；`accession` 仅接受字母、数字、`-`141 长度 3 至 40。

## 3. 业务输出

- `resolve` 成功返回 `{ type, data }`。
  - `stock`/`earnings` 的 `data` 为上游对象的负载，字段以实际响应为准。
  - `filing` 为 `collection` 类型，`data.items` 为引用记录数组，每项包含 `{ ref, text }`。
- `filing` 行内引用：`io-github-sebastianbo-financial-data-7494431b@filing=<TICKER>/<ACCESSION>`，再次读取时通过同一 `get_filings` 工具按该股票拉取后精确过滤该 accession。
- 错误会抛出带 `code` 的异常：
  - `OBJECT_INVALID_REF`：地址格式或标识非法。
  - `OBJECT_NOT_FOUND`：上游明确未找到对象，或集合过滤后为空。
  - `OBJECT_AUTH_REQUIRED`：上游返回鉴权/API Key 类错误。
  - `OBJECT_UPSTREAM_ERROR`：上游返回错误、空响应或非 JSON 响应。
- 搜索失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 当前 `filing` 集合未输出 `links.next/prev`：注册表节选未提供上游分页字段或分页参数的定义，需拿到实际 Schema 后再决定；`stock` 与 `earnings` 也不预取关联对象。

## 4. 上游工具与中间转换

| 私有源键 | 上游工具 | 代码入参 | 中间转换 |
| --- | --- | --- | --- |
| `lician_search_stocks` | `search_stocks` | `{ query }` | 从 `stocks/results/items/data` 或数组识别候选，取 `symbol/ticker/code`，去重大写后生成 `stock` 引用与单行文本 |
| `lician_get_stock` | `get_stock` | `{ ticker }` | 读取上游结构化负载；识别空对象、`found:false`、错误响应并抛错 |
| `lician_get_earnings` | `get_earnings` | `{ ticker }` | 与 `stock` 相同的响应读取与空值校验 |
| `lician_get_filings` | `get_filings` | `{ ticker }` | 从数组或 `filings/results/items/data` 取备案列表，取 `accessionNumber/accession_number/accession/id` 生成行内引用；带 accession 时精确过滤；标题文本由 form、filingDate 等字段拼接为单行 |

调用方不需要先取内部 ID 再拼参数；已知股票代码的 `stock`/`earnings` 引用可直接冷启动读取，`filing` 也可直接用 ticker 读取，或在已知 accession 时用过滤地址读取。所有上游调用均为只读，且只通过 `ctx.mcp.call` 完成。

## 5. 部署与凭据

- `gateway.yaml` 使用 npm 包启动：
  - command：`npx`
  - args：`["-y", "@lician/mcp-server@1.5.0"]`
  - 传输：stdio
  - 环境变量：`LICIAN_API_KEY`，值以 `env:LICIAN_API_KEY` 占位，部署时由运行环境注入真实密钥，文件中不包含任何实际凭据。
- 镜像/替代远端方式：`https://lician.com/api/mcp`，需要请求头 `X-API-Key`，网关中同样只能使用 `env:LICIAN_API_KEY` 占位。本包当前绑定使用 stdio/npm 方式。
- 凭据要求：注册表标明 `/api/v1` 数据工具需要 API Key，且所有示例均为需要密钥的金融数据，因此没有可用的无凭据公开示例。未设置密钥时上游会失败，适配器按错误文本归类为 `OBJECT_AUTH_REQUIRED` 或搜索 `api` 错误。

## 6. 未实测情况与部署前核对

- 本次交付没有实际 API Key，也没有执行联网调用，因此 `search_stocks`、`get_stock`、`get_earnings`、`get_filings` 的真实可用性、限流、返回字段和延迟均未实测。
- 输入节选仅包含注册表元数据（对象名、部署包、远端地址与鉴权要求），没有附带上游 `tools/list` 的完整 Schema。`gateway.yaml` 中的工具名和 `{ ticker }` / `{ query }` 参数名，以及代码中的响应字段兼容列表，属于依据对象命名和 MCP 常见约定所做的绑定，**部署前必须以实际 `tools/list` 返回核对工具名、参数名和响应结构**，如有差异只改对应源绑定及映射字段即可。
- 真实响应若为 `{ data: ... }` 等外层包裹，当前 `stock`/`earnings` 会原样返回该负载；如调用方期望解包，需按实际 Schema 调整 `ensureFound`。
- 搜索候选文本只拼接上游实际返回的代码、名称、交易所等字段，不补造缺失字段。
- 上游若另有 `search_stocks` 的工具名或分页协议，需要同步修改 `gateway.yaml`、manifest 的搜索描述与索引映射后再联调。
