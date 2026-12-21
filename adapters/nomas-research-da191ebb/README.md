# Nomas Research 适配器

## 上游

- 服务：Nomas Research（MCP Registry ID `io.github.carterchencc/nomas`）
- 仓库：`https://github.com/carterchencc/nomas_mcp`（revision `7efd7e31a099ffad3753de2dbcc4d1697e4611b8`）
- MCP 地址：`https://mcp.nomas.fyi/mcp`，Streamable HTTP
- 文档：`https://nomas.fyi/research/mcp`
- 定位：按 CIK/CUSIP 提供结构化 SEC 事件，包括 8-K 条目、Form 144、Form D、FTD 等；不是行情报价，也不是 EDGAR HTML。

## 适配器对象

当前只暴露 `issuer`：

- 地址格式：`nomas-research-da191ebb@issuer=<ticker>`
- 示例：`nomas-research-da191ebb@issuer=AAPL`
- 读取链：`issuer=<ticker>` → 调用网关源 `nomas_da191ebb_lookup_issuer` → 上游只读工具 `lookup_issuer` → 返回发行人 CIK 与当前有效 CUSIP 数据。
- 响应处理：优先使用 `structuredContent`；否则解析文本 JSON。上游返回数组时包装为 `{results:[...]}`，返回标量时包装为 `{value:...}`；空响应或无法解析时抛错。
- 错误映射：上游报错包含认证/API Key/401/403 时返回 `OBJECT_AUTH_REQUIRED`；包含 not found 等信息时返回 `OBJECT_NOT_FOUND`；地址格式错误返回 `OBJECT_INVALID_REF`。

未暴露 `event`、`form`、FTD、XBRL、Form 4、13F 等对象：给出的材料只说明了这些数据集的存在，没有给出对应上游工具名、参数 Schema 或响应结构，无法在不猜测接口的前提下绑定网关源或构造稳定引用。

## 部署

网关片段见 `gateway.yaml`：

- 源 `nomas_da191ebb_lookup_issuer` 绑定上游原生工具 `lookup_issuer`，`adapter_only: true`，远端 Streamable HTTP。
- 扩展键为 `nomas_research_da191ebb`，仅引用该源。
- 不提供搜索能力（`provides: []`），未声明 `search_engines`。

部署前需在网关进程中设置环境变量 `NOMAS_API_KEY`，其值为在 `https://nomas.fyi/AccountManagement` 创建的命名 API Key。网关配置只写 `env:NOMAS_API_KEY` 占位，不包含实际凭据。不要将密钥写入仓库或清单。

## 凭据与权限

- 上游支持 `X-API-Key` 请求头，也支持 OAuth Connect；本网关配置使用 `X-API-Key: env:NOMAS_API_KEY`。
- 未设置或设置错误的密钥时，上游预期返回认证错误，适配器映射为 `OBJECT_AUTH_REQUIRED`。
- 免费、Pro 与 API 套餐的调用限额仍由 Nomas 服务端控制。
- 适配器只调用只读工具 `lookup_issuer`，不调用任何写操作。

## 未实测与待确认

- 作者环境没有可用凭据，也未对 `https://mcp.nomas.fyi/mcp` 发起真实请求，因此没有端到端实测结果。
- 材料给出了工具名 `lookup_issuer` 和“Tickers are reused; start with lookup_issuer (CIK + live CUSIPs)”的说明，但没有给出该工具的完整入参 Schema。当前实现按文档语义使用 `{ticker}` 字段并转为大写；若上游实际字段名或大小写规则不同，需要依据真实工具 Schema 调整 `index.mjs` 中的参数映射。
- `lookup_issuer` 的精确响应字段未在材料中给出，因此 `issuer` 的 Schema 仅约束为对象并保留上游字段，没有臆造具体字段名。
- 示例 `AAPL` 为真实存在的股票代码，仅用于展示地址格式；是否能在当前套餐下成功返回结果需以真实调用为准。
