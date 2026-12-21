# KuroKit 适配器（kurokit-1e0250bd）

- 上游：KuroKit MCP（https://kurokit.com，仓库 ArTechIslandapps/kurokit-mcp）
- 上游地址：https://mcp.kurokit.com/mcp，streamable HTTP，无需本地启动进程
- 平台与身份：上游面向 RSS、网页和官方 API 监控；适配器身份单独使用 adapterId `kurokit-1e0250bd`
- 部署：通过 `gateway.yaml` 的两个远端只读源 `kurokit_get_events`、`kurokit_list_monitors` 接入
- 凭据：上游要求 KuroKit 账户的 Bearer token 或 OAuth。本配置通过环境变量 `KUROKIT_TOKEN` 提供只读 token，请勿把真实凭据写入仓库；可在 https://kurokit.com/dashboard/mcp 创建只读 token（scope `mcp:read`）。若使用 OAuth，需要在网关或客户端侧完成 OAuth，当前片段只配置了 token 头。

## 对象与地址

- `kurokit-1e0250bd@events`：最近事件集合，调用只读工具 `getEvents`
- `kurokit-1e0250bd@event=<id>`：单个事件，从 `getEvents` 结果按 `id` 定位
- `kurokit-1e0250bd@rss-feed=<id>`：RSS 监视，从 `listMonitors` 结果按 `id` 定位，并确认类型字段含 `rss`/`feed`
- `kurokit-1e0250bd@api=<id>`：官方 API 监视，从 `listMonitors` 结果按 `id` 定位，并确认类型字段含 `api`/`official`

## 能力边界与未实测情况

- 所有对象都需要登录后的账户凭据；现有材料未给出任何无需凭据即可读取的公开示例。
- 材料只提供了工具名和用途，没有给出完整的入参、出参 Schema；本实现优先读取 `structuredContent`，回退到文本 JSON，并兼容常见的列表键。未使用真实凭据连接上游实测，实际响应字段若与假设不同，需要按真实结果调整解析。
- 未暴露 `alert`：材料中没有独立读取 alert 的文档化工具或 Schema，因此不猜测、不伪造。
- 未提供搜索能力：没有文档化且可确认的查询参数与结果映射。未传分页参数，仅读取上游默认列表。
- 所有调用只读，仅使用 `getEvents`、`listMonitors`；缺凭据返回 `OBJECT_AUTH_REQUIRED`，找不到返回 `OBJECT_NOT_FOUND`，无效地址返回 `OBJECT_INVALID_REF`。
