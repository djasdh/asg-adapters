# Scoopkit ASG 适配器

## 上游信息

- 适配器 ID：`scoopkit-9c90654e`
- 上游名称：Scoopkit（MCP Registry：`dev.scoopkit/mcp`）
- 上游仓库：<https://github.com/nateslabach/scoopkit-mcp>
- MCP 地址：`https://api.scoopkit.dev/mcp`
- 传输方式：Streamable HTTP
- 上游版本标识：`1.0.1`（材料记录的上游仓库提交为 `95a24e4c20ef68336f98a2f068254ff1dcdcf11e`）

本适配器只读，仅调用 `list_events`、`get_event`、`search`。不会调用 `request_magic_link`、订阅、修改或其他写操作；`taxonomy` 未暴露为独立业务对象，因为当前没有稳定的独立业务引用需求。

## 提供的对象与搜索

### 事件 `event`

- 地址：`scoopkit-9c90654e@event=latest` 或 `scoopkit-9c90654e@event=<event_id>`
- `latest` 通过 `list_events(limit=1)` 取得最新事件，再读取其详情，适合冷启动。
- 具体 ID 直接通过 `get_event(event_id=...)` 读取，返回上游事件对象（优先取响应中的 `event` 字段）。
- 上游文档只给出了 `evt_…` 的格式，没有给出可直接引用的完整示例 ID，因此 manifest 使用可实际解析的 `latest` 示例，不伪造事件 ID。

### 新闻列表 `collection`

- 地址：`scoopkit-9c90654e@news=latest`
- 后续页：`scoopkit-9c90654e@news=after=<URL 编码后的游标>`
- 对应 `list_events`，按时间倒序返回事件引用记录；每行 `ref` 指向对应的 `event=<event_id>`，`text` 取标题、摘要等可读字段。
- 下一页与上一页链接只根据上游返回的游标生成；上游未返回上一页游标时不生成 `prev`，避免产生不可解析的“上一页”引用。

### 搜索

- 搜索引擎 ID：`gateway.search:scoopkit-9c90654e`
- 对应上游 `search(q, limit)`，结果引用事件对象。
- **搜索需要 Pro API Key**。未配置 `SCOOPKIT_API_KEY`、Key 无效或无 Pro 权限时，搜索会返回失败结果，不会伪装成成功。
- 搜索结果的字段结构未在材料中给出完整 Schema，适配器兼容 `results`、`events`、`items` 以及数组形式；无法提取事件 ID 的结果会被忽略。

## 部署与凭据

1. 将 `index.mjs` 与 `asg-extension.json` 放入网关扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，保留唯一源键名 `scoopkit_list_events`、`scoopkit_get_event`、`scoopkit_search`。
3. 上游是托管 HTTP 服务，不需要安装 npm 包或启动本地进程。
4. 事件列表和事件详情无需 API Key，免费层限制为最近 45 天事件、每天 100 次调用；不需要在网关中为这两个源配置凭据。
5. 搜索源使用请求头 `X-Api-Key: env:SCOOPKIT_API_KEY`。部署时如要启用搜索，需在网关环境中设置 `SCOOPKIT_API_KEY`，值为用户自己的 Scoopkit Pro Key。文档中不包含任何实际凭据。
6. 免费 Key 可在 <https://scoopkit.dev/start> 获取，但免费 Key 不增加搜索能力；材料说明 Pro Key 才增加语义搜索、12 个月归档和更高调用额度。

## 未实测与假设说明

- 本交付未在真实网关或真实 Scoopkit 服务上运行验证，也没有使用任何实际 API Key。
- 公开无凭据示例为 `scoopkit-9c90654e@news=latest` 和 `scoopkit-9c90654e@event=latest`；其可用性依赖上游公开免费层持续开放。
- 材料提供了工具名称、用途和部分参数，但没有提供完整的 `list_events`、`get_event`、`search` 响应 Schema。实现按文档线索读取 `events`、`event`、`event_id`/`id`、`next_cursor`/`nextCursor` 等字段，并在列表或详情格式不符合预期时抛错，而不是返回空壳数据。
- 分页实现假设上游在响应中返回可继续使用的不透明游标；如果上游仅返回其他未识别字段，后续页链接可能不会生成。
- 未实现 `article` 对象：材料没有给出独立的文章读取工具或可验证的文章地址格式，无法在不猜测接口的前提下提供。
- 搜索接口依赖 Pro Key，属于有条件能力；无凭据时仅能保证事件列表和事件详情可用。
