# serpgrab Google 搜索与地图适配器

## 上游与地址

- 适配器 ID：`serpgrab-google-search-maps-and-jobs-3ad23d13`
- 上游服务：serpgrab MCP，即 `Fiery-Tools/serpgrab-mcp` 托管的 MCP 服务
- 上游地址：`https://api.serpgrab.com/mcp`（Streamable HTTP，无状态，仅 POST）
- 参考版本：仓库 revision `570db58f7b1baea831785a4e6c2e3bc59acae4fa`，服务版本 `0.1.4`
- 上游工具：
  - `google_search`：Google 网页结果、AI Overview、People also ask 等，参数 `query`、`pages`（1-3）、`country`、`language`、`location`、`time`
  - `google_maps_search`：Google Maps 商户和地点，每页 20 条，参数 `query`、`page`、`ll`、`country`、`language`

## 提供的对象与能力

- `web_search`：用 `web=` 后接 URL 查询参数定位一次网页搜索，读取时调用 `google_search`，返回上游紧凑文本。
  - 示例：`serpgrab-google-search-maps-and-jobs-3ad23d13@web=query=pizza+in+austin`
- `maps_search`：用 `maps=` 后接 URL 查询参数定位一次地图搜索，读取时调用 `google_maps_search`，返回上游紧凑文本。
  - 示例：`serpgrab-google-search-maps-and-jobs-3ad23d13@maps=query=pizza+in+austin+tx`
- 搜索入口 `gateway.search:serpgrab-google-search-maps-and-jobs-3ad23d13`：实际调用 `google_search`，返回一条单行摘要候选，其 `ref` 指向对应的 `web_search` 对象。地图搜索通过 `maps_search` 引用使用。

所有引用都完整保存查询参数，解析时直接重新调用上游，不依赖之前的搜索、工具列表或会话。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入 ASG 扩展目录，设置环境变量 `SERPGRAB_API_KEY` 后由网关加载。`gateway.yaml` 为两个原生工具分别绑定了独立 MCP 源，并只读调用 `google_search` 和 `google_maps_search`。

不使用 npm 包启动，不需要额外依赖。上游是远端 HTTP MCP，不是本地 stdio 进程。

## 凭据要求

- 本适配器按文档使用 `X-API-Key` 请求头，值由环境变量 `SERPGRAB_API_KEY` 提供；仓库中不含任何实际凭据。
- 按上游说明，连接和列出工具可不带密钥，但执行工具需要密钥。免费额度为每月 250 次搜索，可在 `https://serpgrab.com/#signup` 注册获取。
- 上游另支持不提供密钥、按次使用 Base 上的 USDC 通过 x402 付费，以及 RapidAPI Pro 网关（`X-RapidAPI-Key` 与 `X-RapidAPI-Host`）。本适配器未配置 x402 支付，也未配置 RapidAPI 源，这两条路径未在本实现中启用。
- 若未设置 `SERPGRAB_API_KEY`，上游工具调用可能失败；适配器会把带认证/付费特征的错误映射为 `OBJECT_AUTH_REQUIRED`，其他上游错误映射为 `UPSTREAM_ERROR`。

## 未实测与限制说明

- 本适配器未对真实上游执行联网实测，也未验证任何凭据。存在有效密钥时能否成功读取取决于上游服务可用性和账号额度。
- 上游文档说明工具返回“为模型上下文编写的紧凑文本，而非原始 JSON”，材料中未给出该文本的精确格式或 Schema。因此适配器只把上游文本原样放入对象的 `text` 字段，不拆分单条网页结果、地图商户或 `place_id`，也不为这些未验证格式的条目伪造独立引用。
- 每个 `web_search` 或 `maps_search` 引用在读取时都会重新请求上游，可能消耗搜索次数；`google_search` 的 `pages` 最多为 3，`google_maps_search` 每页对应 20 个地点。
- 搜索入口只封装网页搜索；地图能力通过 `maps_search` 对象提供。`location`、`time`、`ll` 等可选参数仅在引用中显式提供时传递。
