# io-github-mrfentmen-tvdb-acedfdd8

TheTVDB 剧集单源适配器。平台为 TheTVDB，适配器身份由上述 `adapterId` 独立标识。

## 上游

- npm 包：`@mrfentmen/tvdb-mcp@1.0.0`
- 来源登记：`io.github.mrfentmen/tvdb-mcp`，仓库 `mrfentmen/awesome-mcps`
- 传输：stdio，由网关通过 `npx -y @mrfentmen/tvdb-mcp@1.0.0` 启动
- 只读：仅使用剧集搜索和剧集详情，不调用任何写操作
- 上游包自行处理 TheTVDB 的登录令牌与 HTTP 请求，适配器只通过 `ctx.mcp.call` 访问它

## 地址与能力

- 对象 `tv-show`：`io-github-mrfentmen-tvdb-acedfdd8@tv-show=<tvdb_id>`
  - 示例：`io-github-mrfentmen-tvdb-acedfdd8@tv-show=121361`
  - 已知数字 ID 可直接冷启动读取，不依赖先搜索或历史会话。
- 搜索入口 `gateway.search:io-github-mrfentmen-tvdb-acedfdd8`
  - 输入剧名关键词，返回带 `tv-show` 引用的单行结果。
  - 搜索数量受 `options.recallLimit` 控制，适配器内限制在 1 至 50，默认 10。

## 部署

1. 将 `gateway.yaml` 中的源并入网关配置；两个源分别绑定上游的搜索工具和详情工具。
2. 为网关进程设置环境变量 `TVDB_API_KEY`。该值必须是 TheTVDB 签发的 API key，可由 TheTVDB 免费账户申请。
3. 运行网关并启用扩展 `io-github-mrfentmen-tvdb-acedfdd8`。适配器不读取密钥文件，也不包含任何实际凭据。

缺少或无效的 `TVDB_API_KEY` 会导致上游报错，此时对象读取返回 `OBJECT_AUTH_REQUIRED`，搜索返回 `kind: "auth"`。

## 映射依据与未实测情况

- 任务节选可确认：包名与版本、stdio 传输、提供剧集搜索和详情、需要免费 API key。
- 节选未逐项列出上游工具名、入参和完整响应 Schema。本适配器按 `search_series`（`query`、`limit`）和 `get_series`（`id`）进行映射；响应兼容 `structuredContent` 或文本 JSON，并兼容常见的结果包装字段。
- 编写环境没有真实 `TVDB_API_KEY`，因此未对真实上游做联网实测，也未验证包在 npm 上的实时可用性。若上游实际工具名、入参名或响应结构与上述映射不一致，需要按上游实际 Schema 调整 `gateway.yaml` 与 `index.mjs`。
- 示例中的 `121361` 仅为 TheTVDB 剧集 ID 格式示例；是否可读取仍取决于 API key 与上游当前数据。
