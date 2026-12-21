# 预测校准账本适配器（calibration-ledger-forecast-track-re-9437fdd5）

本包把 Apify 托管的 Calibration Ledger MCP（`publicrecords/calibration-ledger`，beta）收束成一个业务对象 `track-record` 和一个搜索入口。它只读访问上游，不复制上游工具清单，不把上游内部 ID 暴露给调用者。

## 业务输入

1. **搜索**：`engine.runtime.search(query, options, ctx)`
   - `query`：机构名称或股票代码。已知机构可直接写 `IMF`、`OECD`、`Fed`、`Federal Reserve`、`ECB SPF`、`欧洲央行` 等；上市发行人可写股票代码，如 `AAPL`。
   - `options.recallLimit`：候选数量上限，默认 10；已知机构最多展开 4 个，单次上游拉取行数最多 5。
2. **对象读取**：`resolve(address, meta, ctx)`
   - 地址格式：`calibration-ledger-forecast-track-re-9437fdd5@track-record=<token>`。
   - 机构 token：`imf`、`oecd`、`fed`、`ecb-spf`。
   - 上市发行人 token：`issuer-<代码或名称>`，例如 `issuer-AAPL`。token 由搜索阶段生成，也可由已知代码冷启动构造。
   - 读取是冷启动的，只依赖地址本身，不依赖先前的搜索、会话或工具列表。

## 输出

1. **搜索**成功返回：

```json
{
  "ok": true,
  "latencyMs": 1234,
  "results": [
    {
      "ref": "calibration-ledger-forecast-track-re-9437fdd5@track-record=imf",
      "text": "IMF（国际货币基金组织） | 5 条预测记录 | indicator: ... | error: ... | bias: ..."
    }
  ]
}
```

每个候选单行文本，不换行；失败返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

2. **对象读取**成功返回：

```json
{
  "type": "track-record",
  "data": {
    "organization": "IMF",
    "title": "IMF（国际货币基金组织）",
    "count": 120,
    "records": [
      { "...": "上游返回的预测/误差/偏差原始字段" }
    ]
  }
}
```

`records` 为上游预测记录行，行内字段保持上游原样；逐条预测没有稳定独立地址，因此不生成子引用。上游分页语义未在节选中给出，本包不预取后续页，也不伪造 `links.next`。

错误码：地址不合法为 `OBJECT_INVALID_REF`；上游要求 Apify 凭据为 `OBJECT_AUTH_REQUIRED`；无记录为 `OBJECT_NOT_FOUND`；其余上游错误按原始消息抛出。

## 上游工具与中间转换

- **MCP 端点**：`https://mcp.apify.com?tools=publicrecords/calibration-ledger`（Streamable HTTP）。
- **私有绑定**：`gateway.yaml` 中源键 `calibration_ledger_track` 绑定上游工具 `calibration_ledger_track_record`，并设置 `adapter_only: true`。
- **调用**：`index.mjs` 只通过 `ctx.mcp.call('calibration_ledger_track', {organization, maxItems})` 读取上游。
- **参数转换**：
  - 已知机构别名归一为 `IMF`、`OECD`、`Fed`、`ECB SPF`。
  - 未知查询原样作为 `organization` 传给上游；搜索生成的 token 为 `issuer-<slug>`，读取时把 slug 中的 `-`/`.` 还原为空格后作为 `organization`。
  - `maxItems`：搜索最多 5，对象读取 200。
- **响应转换**：
  - 优先读取 `structuredContent`；否则拼接 `content[].text` 并解析 JSON。
  - 从数组，或 `items` / `records` / `results` / `rows` / `forecasts`，或 `data` / `result` 下的同名数组提取记录行；单个对象包装为一行。
  - 搜索摘要取首条记录的常见字段（indicator、metric、variable、series、horizon、vintage、error、bias），无匹配字段时回退到首条字段名；文本压缩为单行。
- **认证识别**：上游 `isError` 且消息含 auth/token/401/403/credential/apify 时映射为 `OBJECT_AUTH_REQUIRED`。

## 部署与凭据

1. 将三个文件放入扩展目录，`entry` 指向 `index.mjs`。
2. `gateway.yaml` 使用远端 HTTP 传输，`Authorization` 只写占位 `env:APIFY_TOKEN`，文件中不含任何实际凭据。
3. 部署环境需提供 `APIFY_TOKEN`。由于网关把 `env:` 原样注入请求头，请将其设为完整的 `Bearer <你的 Apify API Token>`（含 `Bearer ` 前缀）；也可由支持 Apify OAuth 的客户端完成授权，但本片段使用静态请求头方式。
4. 运行上游 Actor 会在你自己的 Apify 账号产生费用；该 MCP 为 beta，价格与配额以上游 Actor 页面为准。
5. `extensions` 键严格等于 manifest 的 `adapterId`，`mcp_sources` 非空且与 `search.sources` 中的源键一致。

## 未实测与假设

- 节选提供了服务器清单、端点、认证要求和业务描述，但没有给出上游 MCP 的工具清单与输入 Schema。
- 本包按同仓库 `tools/*.json` 的“品牌_动作”命名约定，假设上游工具名为 `calibration_ledger_track_record`；并按同类 Actor 的输入习惯假设参数为 `organization` 与 `maxItems`。这两点在真实环境中尚未实测。
- 若部署前通过上游 `tools/list` 或真实 Actor 输入页确认到不同工具名/字段名，只需同步修改 `gateway.yaml` 的 `tool` 以及 `index.mjs` 中 `callLedger` 的参数与提取键，无需改动对外对象与地址格式。
- 上市发行人目录未随节选提供，因此不内置任何股票代码或发行人 ID，也不猜测代码映射；仅支持调用者显式给出的代码/名称 token，待上游返回真实记录后才视为可读到数据。
- 未进行真实凭据下的联调、速率限制测试和分页测试。
